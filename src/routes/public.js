import { z } from "zod";
import { AppError, conflito, invalido, naoEncontrado, validar } from "../errors.js";
import { db, transaction } from "../db/client.js";
import {
  agendamentosNaData,
  auditar,
  buscarAgendamento,
  buscarPorIdempotencia,
  buscarServicos,
  buscarTenantPorSlug,
  expedientesPorBarbeiro,
  folgasNaData,
  gerarCodigo,
  inserirAgendamento,
  inserirItens,
  listarAgendamentosPorTelefone,
  listarBarbeiros,
  listarServicos,
  upsertCliente,
} from "../data.js";
import { calcularDisponibilidade, PASSO_MIN } from "../core/disponibilidade.js";
import { agoraNoFuso, dataValida, hhmm } from "../core/tempo.js";

/* ---------- Schemas ---------- */

const dataSchema = z
  .string()
  .refine(dataValida, "Use uma data válida no formato AAAA-MM-DD.");

const telefoneSchema = z
  .string()
  .transform((v) => v.replace(/\D/g, ""))
  .refine(
    (v) => v.length === 10 || v.length === 11,
    "Informe um WhatsApp com DDD.",
  );

const nomeSchema = z
  .string()
  .min(2, "Informe seu nome.")
  .max(80, "Nome muito longo.");

const agendamentoSchema = z.object({
  serviceIds: z
    .array(z.number().int().positive())
    .min(1, "Escolha ao menos um serviço.")
    .max(8, "Serviços demais para um único atendimento."),
  barberId: z
    .union([z.number().int().positive(), z.literal("any")])
    .default("any"),
  date: dataSchema,
  startMin: z.number().int().min(0).max(1439),
  name: nomeSchema,
  phone: telefoneSchema,
  idempotencyKey: z.string().min(8).max(100).optional(),
  notes: z.string().max(500).optional(),
});

const telefoneBody = z.object({ phone: telefoneSchema });

const remarcarSchema = z.object({
  phone: telefoneSchema,
  date: dataSchema,
  startMin: z.number().int().min(0).max(1439),
  barberId: z.union([z.number().int().positive(), z.literal("any")]).optional(),
});

/* ---------- Helpers ---------- */

function temaDoTenant(tenant) {
  let tema = {};
  try {
    tema = JSON.parse(tenant.theme_json || "{}");
  } catch {
    tema = {};
  }
  // Defesa extra: só devolve logo em formato de imagem raster confiável.
  if (
    typeof tema.logo !== "string" ||
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/.test(tema.logo)
  ) {
    delete tema.logo;
  }
  if (typeof tema.agentLabel !== "string" || tema.agentLabel.length > 24) {
    delete tema.agentLabel;
  }
  return tema;
}

function agendamentoPublico(b) {
  return {
    code: b.code,
    status: b.status,
    date: b.date,
    startMin: b.start_min,
    start: hhmm(b.start_min),
    endMin: b.end_min,
    end: hhmm(b.end_min),
    durationMin: b.end_min - b.start_min,
    totalCents: b.total_cents,
    barber: { id: b.barber_id, name: b.barberName },
    services: b.services.map((s) => ({
      id: s.id,
      name: s.name,
      durationMin: s.durationMin,
      priceCents: s.priceCents,
    })),
    customer: { name: b.customerName, phone: b.customerPhone },
    createdAt: b.created_at,
  };
}

function carregarServicos(tenantId, idsBrutos) {
  const ids = [...new Set(idsBrutos)];
  const servicos = buscarServicos(tenantId, ids);
  if (servicos.length !== ids.length) {
    throw invalido("Um ou mais serviços não existem ou estão inativos.");
  }
  return { ids, servicos };
}

function contextoDisponibilidade(tenant, data) {
  return {
    barbeiros: listarBarbeiros(tenant.id),
    expedientes: expedientesPorBarbeiro(tenant.id),
    folgas: folgasNaData(tenant.id, data),
    agendamentos: agendamentosNaData(tenant.id, data),
  };
}

/* ---------- Rotas ---------- */

export default async function rotasPublicas(app) {
  // Resolve a barbearia pelo slug. Hook encapsulado: vale só para estas rotas.
  app.addHook("preHandler", async (req, reply) => {
    const tenant = buscarTenantPorSlug(req.params.slug);
    if (!tenant || tenant.status !== "active") {
      return reply.code(404).send({
        error: "tenant_not_found",
        message: "Barbearia não encontrada.",
      });
    }
    req.tenant = tenant;
  });

  // GET /api/:slug — identidade pública da barbearia
  app.get("/:slug", async (req) => {
    const t = req.tenant;
    return {
      slug: t.slug,
      name: t.name,
      timezone: t.timezone,
      phone: t.phone,
      address: t.address,
      theme: temaDoTenant(t),
    };
  });

  // GET /api/:slug/services
  app.get("/:slug/services", async (req) => {
    const servicos = listarServicos(req.tenant.id);
    return {
      services: servicos.map((s) => ({
        id: s.id,
        name: s.name,
        durationMin: s.durationMin,
        priceCents: s.priceCents,
      })),
    };
  });

  // GET /api/:slug/barbers
  app.get("/:slug/barbers", async (req) => {
    const b = req.tenant.id;
    const barbeiros = listarBarbeiros(b);
    const expedientes = expedientesPorBarbeiro(b);
    return {
      barbers: barbeiros.map((x) => {
        const horarios = expedientes.get(x.id) ?? {};
        return {
          id: x.id,
          name: x.name,
          bio: x.bio,
          hours: Object.fromEntries(
            Object.entries(horarios).map(([dia, h]) => [
              dia,
              { openMin: h.openMin, closeMin: h.closeMin, open: hhmm(h.openMin), close: hhmm(h.closeMin) },
            ]),
          ),
        };
      }),
    };
  });

  // GET /api/:slug/availability?date=2026-12-04&services=1,2&barber=any
  app.get("/:slug/availability", async (req) => {
    const tenant = req.tenant;
    const { date, services, barber } = req.query ?? {};

    if (!dataValida(date)) throw invalido("Parâmetro 'date' inválido (AAAA-MM-DD).");
    if (typeof services !== "string" || !/^\d+(,\d+)*$/.test(services)) {
      throw invalido("Parâmetro 'services' deve ser uma lista de IDs, ex.: 1,2.");
    }
    let barbeiro = "any";
    if (barber !== undefined && barber !== "any") {
      const n = Number(barber);
      if (!Number.isInteger(n) || n <= 0) throw invalido("Parâmetro 'barber' inválido.");
      barbeiro = n;
    }

    const ids = services.split(",").map(Number);
    const { servicos } = carregarServicos(tenant.id, ids);
    const ctx = contextoDisponibilidade(tenant, date);

    const resultado = calcularDisponibilidade({
      tenant,
      servicos,
      ...ctx,
      data: date,
      barbeiro,
    });

    return {
      date,
      step: PASSO_MIN,
      durationMin: resultado.duracaoMin,
      totalCents: resultado.totalCents,
      slots: resultado.slots.map((s) => ({
        startMin: s.startMin,
        start: hhmm(s.startMin),
        barberIds: s.barberIds,
      })),
    };
  });

  // POST /api/:slug/bookings
  app.post("/:slug/bookings", async (req, reply) => {
    const tenant = req.tenant;
    const body = validar(agendamentoSchema, req.body);
    const { servicos } = carregarServicos(tenant.id, body.serviceIds);

    const hoje = agoraNoFuso(tenant.timezone);
    if (body.date < hoje.data) {
      throw invalido("Não é possível agendar para uma data que já passou.");
    }

    const resultado = transaction(() => {
      if (body.idempotencyKey) {
        const existente = buscarPorIdempotencia(tenant.id, body.idempotencyKey);
        if (existente) return { codigo: existente.code, novo: false };
      }

      const ctx = contextoDisponibilidade(tenant, body.date);
      const disp = calcularDisponibilidade({
        tenant,
        servicos,
        ...ctx,
        data: body.date,
        barbeiro: body.barberId,
      });

      const slot = disp.slots.find((s) => s.startMin === body.startMin);
      if (!slot) {
        throw conflito(
          "Esse horário acabou de ser ocupado. Escolha outro.",
        );
      }

      const barberId = slot.barberIds[0];
      const clienteId = upsertCliente(tenant.id, body.name, body.phone);
      const codigo = gerarCodigo(tenant.id);

      const bookingId = inserirAgendamento({
        tenantId: tenant.id,
        code: codigo,
        customerId: clienteId,
        barberId,
        date: body.date,
        startMin: body.startMin,
        endMin: body.startMin + disp.duracaoMin,
        totalCents: disp.totalCents,
        notes: body.notes,
        idempotencyKey: body.idempotencyKey,
      });

      inserirItens(bookingId, servicos);
      auditar(tenant.id, `cliente:${body.phone}`, "booking.create", "booking", bookingId, {
        code: codigo,
        date: body.date,
        startMin: body.startMin,
        barberId,
      });

      return { codigo, novo: true };
    });

    const registro = buscarAgendamento(tenant.id, resultado.codigo);
    return reply.code(resultado.novo ? 201 : 200).send(agendamentoPublico(registro));
  });

  // GET /api/:slug/bookings?phone=81999999999 — lista os agendamentos do telefone
  app.get("/:slug/bookings", async (req) => {
    const tenant = req.tenant;
    const { phone } = validar(telefoneBody, req.query ?? {});
    const lista = listarAgendamentosPorTelefone(tenant.id, phone);
    return { bookings: lista.map(agendamentoPublico) };
  });

  // GET /api/:slug/bookings/:code?phone=81999999999 (telefone opcional)
  app.get("/:slug/bookings/:code", async (req) => {
    const tenant = req.tenant;
    const telefone = String(req.query?.phone ?? "").replace(/\D/g, "");
    const registro = buscarAgendamento(tenant.id, req.params.code);
    if (!registro) throw naoEncontrado("Agendamento não encontrado.");
    if (telefone && registro.customerPhone !== telefone) {
      throw new AppError(403, "forbidden", "Telefone não confere com o agendamento.");
    }
    return agendamentoPublico(registro);
  });

  // POST /api/:slug/bookings/:code/cancel
  app.post("/:slug/bookings/:code/cancel", async (req) => {
    const tenant = req.tenant;
    const { phone } = validar(telefoneBody, req.body);

    const registro = transaction(() => {
      const b = buscarAgendamento(tenant.id, req.params.code);
      if (!b) throw naoEncontrado("Agendamento não encontrado.");
      if (b.customerPhone !== phone) {
        throw new AppError(403, "forbidden", "Telefone não confere com o agendamento.");
      }
      if (b.status !== "confirmed") {
        throw conflito("Este agendamento não está ativo.");
      }

      const agora = agoraNoFuso(tenant.timezone);
      if (b.date < agora.data || (b.date === agora.data && b.start_min <= agora.minutos)) {
        throw conflito("Não é possível cancelar um horário que já começou.");
      }

      db.prepare(
        "UPDATE bookings SET status = 'cancelled', updated_at = datetime('now') WHERE id = ?",
      ).run(b.id);
      auditar(tenant.id, `cliente:${phone}`, "booking.cancel", "booking", b.id, {
        code: b.code,
      });
      return buscarAgendamento(tenant.id, b.code);
    });

    return agendamentoPublico(registro);
  });

  // PATCH /api/:slug/bookings/:code — remarcar
  app.patch("/:slug/bookings/:code", async (req) => {
    const tenant = req.tenant;
    const body = validar(remarcarSchema, req.body);

    const hoje = agoraNoFuso(tenant.timezone);
    if (body.date < hoje.data) {
      throw invalido("Não é possível reagendar para uma data que já passou.");
    }

    const registro = transaction(() => {
      const b = buscarAgendamento(tenant.id, req.params.code);
      if (!b) throw naoEncontrado("Agendamento não encontrado.");
      if (b.customerPhone !== body.phone) {
        throw new AppError(403, "forbidden", "Telefone não confere com o agendamento.");
      }
      if (b.status !== "confirmed") {
        throw conflito("Este agendamento não está ativo.");
      }

      const servicos = b.services.map((s) => ({
        id: s.id,
        name: s.name,
        durationMin: s.durationMin,
        priceCents: s.priceCents,
      }));
      const ctx = contextoDisponibilidade(tenant, body.date);
      const disp = calcularDisponibilidade({
        tenant,
        servicos,
        ...ctx,
        data: body.date,
        barbeiro: body.barberId ?? "any",
        ignorarAgendamentoId: b.id,
      });

      const slot = disp.slots.find((s) => s.startMin === body.startMin);
      if (!slot) throw conflito("Esse horário acabou de ser ocupado. Escolha outro.");

      const barberId = slot.barberIds[0];
      db.prepare(
        `UPDATE bookings
            SET date = ?, start_min = ?, end_min = ?, barber_id = ?,
                updated_at = datetime('now')
          WHERE id = ?`,
      ).run(
        body.date,
        body.startMin,
        body.startMin + disp.duracaoMin,
        barberId,
        b.id,
      );
      auditar(tenant.id, `cliente:${body.phone}`, "booking.reschedule", "booking", b.id, {
        code: b.code,
        from: { date: b.date, startMin: b.start_min },
        to: { date: body.date, startMin: body.startMin },
      });
      return buscarAgendamento(tenant.id, b.code);
    });

    return agendamentoPublico(registro);
  });
}
