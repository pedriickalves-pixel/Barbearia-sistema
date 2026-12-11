import { z } from "zod";
import { AppError, conflito, invalido, naoEncontrado, validar } from "../errors.js";
import { config } from "../config.js";
import {
  COOKIE_SESSAO,
  DIAS_SESSAO,
  apagarOutrasSessoes,
  apagarSessao,
  buscarSessao,
  criarSessao,
} from "../core/sessao.js";
import { conferirSenha, hashSenha } from "../core/senha.js";
import { agoraNoFuso, dataValida, hhmm, somarDias } from "../core/tempo.js";
import {
  apagarFolga,
  atualizarBarbeiro,
  atualizarSenhaUsuario,
  atualizarServico,
  atualizarTenant,
  auditar,
  barbeiroDoUsuario,
  buscarAgendamentoPorId,
  buscarBarbeiroDoTenant,
  buscarLoginDoTenant,
  buscarServicoDoTenant,
  buscarTenantPorSlug,
  buscarUsuarioPorEmail,
  buscarUsuarioPorId,
  cancelarAgendamento,
  criarBarbeiro,
  criarFolga,
  criarServico,
  horariosDoBarbeiro,
  listarAgendamentos,
  listarBarbeirosAdmin,
  listarFolgas,
  listarMemberships,
  listarServicosAdmin,
  substituirHorarios,
} from "../data.js";

/* ---------- Regras ---------- */

const GESTORES = new Set(["owner", "manager"]);
const gerente = (sessao) => GESTORES.has(sessao.role);

/* ---------- Schemas ---------- */

const loginSchema = z
  .object({
    // Slug da barbearia. Sem ele, o login só funciona por e-mail (compatibilidade).
    tenant: z.string().trim().min(1).max(40).optional(),
    slug: z.string().trim().min(1).max(40).optional(),
    // Nome de usuário (preferido) ou e-mail.
    login: z.string().trim().min(1).max(200).optional(),
    email: z.string().trim().min(1).max(200).optional(),
    password: z.string().min(1, "Informe a senha.").max(200),
  })
  .refine((d) => d.login || d.email, {
    message: "Informe o usuário ou o e-mail.",
  });

const trocarSenhaSchema = z.object({
  currentPassword: z.string().min(1, "Informe a senha atual.").max(200),
  newPassword: z
    .string()
    .min(6, "A nova senha precisa ter pelo menos 6 caracteres.")
    .max(200, "A nova senha é muito longa."),
});

const servicoSchema = z.object({
  name: z.string().trim().min(2, "Nome muito curto.").max(60, "Nome muito longo."),
  durationMin: z.number().int().min(5, "Duração mínima de 5 min.").max(480, "Duração máxima de 8 h."),
  priceCents: z.number().int().min(0).max(1_000_000, "Preço máximo R$ 10.000."),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
const servicoPatchSchema = servicoSchema.partial();

const emailSchema = z
  .string()
  .trim()
  .max(120, "E-mail muito longo.")
  .refine((v) => v === "" || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v), "Informe um e-mail válido.")
  .nullable()
  .optional();

const senhaSchema = z
  .string()
  .min(6, "A senha precisa ter pelo menos 6 caracteres.")
  .max(200, "A senha é muito longa.");

const barbeiroSchema = z.object({
  name: z.string().trim().min(2, "Nome muito curto.").max(60, "Nome muito longo."),
  bio: z.string().trim().max(200, "Bio muito longa.").nullable().optional(),
  email: emailSchema,
  password: senhaSchema.optional(),
  active: z.boolean().optional(),
  sortOrder: z.number().int().min(0).max(9999).optional(),
});
const barbeiroNovoSchema = barbeiroSchema.extend({ password: senhaSchema });
const barbeiroPatchSchema = barbeiroSchema.partial();

const horaSchema = z
  .object({
    weekday: z.number().int().min(0).max(6),
    openMin: z.number().int().min(0).max(1439),
    closeMin: z.number().int().min(1).max(1440),
  })
  .refine((h) => h.openMin < h.closeMin, {
    message: "O horário de abertura deve ser antes do fechamento.",
  });
const horasSchema = z.object({ hours: z.array(horaSchema).max(7) });

const folgaSchema = z.object({
  date: z.string().refine(dataValida, "Use uma data válida (AAAA-MM-DD)."),
  reason: z.string().trim().max(120).nullable().optional(),
});

const logoSchema = z
  .string()
  .max(900_000, "Logo muito grande.")
  .regex(
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/,
    "Formato de logo inválido.",
  )
  .nullable()
  .optional();

function fusoHorarioValido(valor) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: valor });
    return true;
  } catch {
    return false;
  }
}

const configSchema = z.object({
  name: z.string().trim().min(2).max(60),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(2, "Slug muito curto.")
    .max(40, "Slug muito longo.")
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, "Use apenas letras, números e hífens."),
  timezone: z
    .string()
    .trim()
    .min(3)
    .max(60)
    .refine(fusoHorarioValido, "Fuso horário inválido."),
  phone: z.string().trim().max(30).nullable().optional(),
  address: z.string().trim().max(120).nullable().optional(),
  theme: z
    .object({
      accent: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      accentInk: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      bg: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      surface: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      surface2: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      line: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      text: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      muted: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      hover: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      danger: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      ok: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Cor inválida.").optional(),
      agentLabel: z
        .string()
        .trim()
        .min(2, "Termo muito curto.")
        .max(24, "Termo muito longo.")
        .nullable()
        .optional(),
      logo: logoSchema,
    })
    .optional(),
});

const agendaSchema = z.object({
  from: z.string().refine(dataValida, "Data inicial inválida.").optional(),
  to: z.string().refine(dataValida, "Data final inválida.").optional(),
  status: z.enum(["all", "confirmed", "cancelled", "completed", "no_show"]).optional(),
  barberId: z.coerce.number().int().positive().optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
});

/* ---------- Sessão ---------- */

function tokenDoCookie(req) {
  return req.cookies?.[COOKIE_SESSAO] ?? null;
}

async function exigirSessao(req) {
  const sessao = buscarSessao(tokenDoCookie(req));
  if (!sessao) throw new AppError(401, "unauthorized", "Faça login para continuar.");
  if (req.method !== "GET" && req.headers["x-tk-admin"] !== "1") {
    throw new AppError(403, "forbidden", "Requisição não autorizada.");
  }
  req.sessao = sessao;
}

function sessaoPublica(s) {
  const barbeiro = s.role === "barber" ? barbeiroDoUsuario(s.tenantId, s.userId) : null;
  return {
    user: {
      id: s.userId,
      name: s.userName,
      // Barbeiro sem e-mail tem um endereço interno; não vale expor na tela.
      email: s.email?.endsWith("@local.invalid") ? null : s.email,
    },
    tenant: {
      id: s.tenantId,
      slug: s.tenantSlug,
      name: s.tenantName,
      timezone: s.timezone,
    },
    role: s.role,
    barber: barbeiro ? { id: barbeiro.id, name: barbeiro.name } : null,
  };
}

function exigirGerente(req) {
  if (!gerente(req.sessao)) {
    throw new AppError(403, "forbidden", "Apenas dono ou gerente podem alterar isto.");
  }
}

function barbeiroAcessivel(req, barberId) {
  if (gerente(req.sessao)) return;
  const proprio = barbeiroDoUsuario(req.sessao.tenantId, req.sessao.userId);
  if (!proprio || proprio.id !== barberId) {
    throw new AppError(403, "forbidden", "Você só pode editar o seu próprio expediente.");
  }
}

function carregarBarbeiro(req, id) {
  const barbeiro = buscarBarbeiroDoTenant(req.sessao.tenantId, Number(id));
  if (!barbeiro) throw naoEncontrado("Agente não encontrado.");
  return barbeiro;
}

function carregarServico(req, id) {
  const servico = buscarServicoDoTenant(req.sessao.tenantId, Number(id));
  if (!servico) throw naoEncontrado("Serviço não encontrado.");
  return servico;
}

function traduzirUnico(erro, mensagem) {
  if (String(erro?.code).startsWith("SQLITE_CONSTRAINT")) {
    throw conflito(mensagem);
  }
  throw erro;
}

function agendamentoAdmin(b) {
  return {
    id: b.id,
    code: b.code,
    date: b.date,
    startMin: b.startMin,
    endMin: b.endMin,
    start: hhmm(b.startMin),
    end: hhmm(b.endMin),
    status: b.status,
    totalCents: b.totalCents,
    createdAt: b.createdAt,
    customer: { name: b.customerName, phone: b.customerPhone },
    barber: { id: b.barberId, name: b.barberName },
    services: b.services,
  };
}

/* ---------- Limite de tentativas de login ---------- */

const tentativas = new Map(); // ip -> { total, bloqueadoAte }
const MAX_TENTATIVAS = 8;
const JANELA_MS = 10 * 60 * 1000;

function verificarLimite(ip) {
  const agora = Date.now();
  const registro = tentativas.get(ip);
  if (!registro) return;
  if (registro.bloqueadoAte > agora) {
    const segundos = Math.ceil((registro.bloqueadoAte - agora) / 1000);
    throw new AppError(429, "too_many_attempts", `Muitas tentativas. Tente em ${segundos}s.`);
  }
  if (agora - registro.inicio > JANELA_MS) tentativas.delete(ip);
}

function anotarFalha(ip) {
  const agora = Date.now();
  const registro = tentativas.get(ip) ?? { total: 0, inicio: agora, bloqueadoAte: 0 };
  registro.total++;
  if (registro.total >= MAX_TENTATIVAS) registro.bloqueadoAte = agora + JANELA_MS;
  tentativas.set(ip, registro);
}

/* ---------- Rotas ---------- */

export default async function rotasAdmin(app) {
  app.post("/login", async (req, reply) => {
    verificarLimite(req.ip);
    const body = validar(loginSchema, req.body);

    const identificador = body.login ?? body.email;
    const tenantSlug = body.tenant ?? body.slug;
    let usuario = null;
    let escolhida = null;

    if (tenantSlug) {
      // Login por nome (ou e-mail) dentro da barbearia informada.
      const login = buscarLoginDoTenant(tenantSlug, identificador);
      if (login) {
        usuario = { id: login.userId, passwordHash: login.passwordHash };
        escolhida = { tenantId: login.tenantId };
      }
    } else {
      // Compatibilidade: login antigo por e-mail, sem informar a barbearia.
      usuario = buscarUsuarioPorEmail(identificador);
      if (usuario) {
        const memberships = listarMemberships(usuario.id);
        if (memberships.length) escolhida = memberships[0];
      }
    }

    if (!usuario || !escolhida || !conferirSenha(body.password, usuario.passwordHash)) {
      anotarFalha(req.ip);
      throw new AppError(401, "invalid_credentials", "Usuário ou senha incorretos.");
    }

    const token = criarSessao(usuario.id, escolhida.tenantId);
    tentativas.delete(req.ip);

    reply.setCookie(COOKIE_SESSAO, token, {
      path: "/",
      httpOnly: true,
      sameSite: "lax",
      secure: config.ambiente === "production",
      maxAge: DIAS_SESSAO * 24 * 60 * 60,
    });
    return sessaoPublica(buscarSessao(token));
  });

  app.post("/logout", async (req, reply) => {
    apagarSessao(tokenDoCookie(req));
    reply.clearCookie(COOKIE_SESSAO, { path: "/" });
    return { ok: true };
  });

  /* ----- daqui para baixo exige sessão ----- */

  const rota = (metodo, caminho, handler, opcoes = {}) =>
    app.route({
      method: metodo,
      url: caminho,
      ...opcoes,
      preHandler: [exigirSessao],
      handler,
    });

  rota("GET", "/me", async (req) => sessaoPublica(req.sessao));

  /* ----- Minha conta ----- */

  rota("POST", "/password", async (req) => {
    const body = validar(trocarSenhaSchema, req.body);
    const usuario = buscarUsuarioPorId(req.sessao.userId);
    if (!usuario || !conferirSenha(body.currentPassword, usuario.passwordHash)) {
      throw new AppError(403, "invalid_password", "Senha atual incorreta.");
    }
    if (body.currentPassword === body.newPassword) {
      throw invalido("A nova senha precisa ser diferente da atual.");
    }

    atualizarSenhaUsuario(req.sessao.userId, hashSenha(body.newPassword));
    // Segurança: derruba os outros dispositivos, mantém esta sessão.
    apagarOutrasSessoes(req.sessao.userId, tokenDoCookie(req));
    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "user.password",
      "user",
      req.sessao.userId,
    );
    return { ok: true };
  });

  /* ----- Agenda ----- */

  rota("GET", "/bookings", async (req) => {
    const q = validar(agendaSchema, req.query ?? {});
    const hoje = agoraNoFuso(req.sessao.timezone).data;
    const de = q.from ?? hoje;
    const ate = q.to ?? somarDias(de, 30);
    if (ate < de) throw invalido("A data final precisa ser igual ou posterior à inicial.");

    // Dono/gerente vê a barbearia; barbeiro vê apenas a própria agenda.
    let barberId = null;
    if (gerente(req.sessao)) {
      barberId = q.barberId ?? null;
    } else {
      const proprio = barbeiroDoUsuario(req.sessao.tenantId, req.sessao.userId);
      if (!proprio) return { from: de, to: ate, bookings: [] };
      barberId = proprio.id;
    }

    const lista = listarAgendamentos(req.sessao.tenantId, {
      de,
      ate,
      status: q.status ?? "confirmed",
      barberId,
      limite: q.limit ?? 200,
    });

    return { from: de, to: ate, bookings: lista.map(agendamentoAdmin) };
  });

  rota("POST", "/bookings/:id/cancel", async (req) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw invalido("Agendamento inválido.");

    const agendamento = buscarAgendamentoPorId(req.sessao.tenantId, id);
    if (!agendamento) throw naoEncontrado("Agendamento não encontrado.");

    if (!gerente(req.sessao)) {
      const proprio = barbeiroDoUsuario(req.sessao.tenantId, req.sessao.userId);
      if (!proprio || proprio.id !== agendamento.barberId) {
        throw new AppError(403, "forbidden", "Você só pode cancelar a sua própria agenda.");
      }
    }

    if (agendamento.status !== "confirmed") {
      throw conflito("Este agendamento não está ativo.");
    }

    const agora = agoraNoFuso(req.sessao.timezone);
    if (
      agendamento.date < agora.data ||
      (agendamento.date === agora.data && agendamento.startMin <= agora.minutos)
    ) {
      throw conflito("Não é possível cancelar um horário que já começou.");
    }

    if (!cancelarAgendamento(req.sessao.tenantId, agendamento.id)) {
      throw conflito("Este agendamento não está ativo.");
    }

    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "booking.cancel",
      "booking",
      agendamento.id,
      { code: agendamento.code, origem: "painel" },
    );

    return { booking: agendamentoAdmin(buscarAgendamentoPorId(req.sessao.tenantId, id)) };
  });

  /* ----- Serviços ----- */

  rota("GET", "/services", async (req) => ({
    services: listarServicosAdmin(req.sessao.tenantId),
  }));

  rota("POST", "/services", async (req, reply) => {
    exigirGerente(req);
    const body = validar(servicoSchema, req.body);
    let servico;
    try {
      servico = criarServico(req.sessao.tenantId, body);
    } catch (erro) {
      traduzirUnico(erro, "Já existe um serviço com esse nome.");
    }
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "service.create", "service", servico.id, body);
    return reply.code(201).send({ service: servico });
  });

  rota("PATCH", "/services/:id", async (req) => {
    exigirGerente(req);
    const atual = carregarServico(req, req.params.id);
    const dados = validar(servicoPatchSchema, req.body);
    let servico;
    try {
      servico = atualizarServico(req.sessao.tenantId, atual.id, dados);
    } catch (erro) {
      traduzirUnico(erro, "Já existe um serviço com esse nome.");
    }
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "service.update", "service", atual.id, dados);
    return { service: servico };
  });

  // Não apaga de verdade: agendamentos antigos guardam o nome/preço como snapshot.
  rota("DELETE", "/services/:id", async (req) => {
    exigirGerente(req);
    const atual = carregarServico(req, req.params.id);
    const servico = atualizarServico(req.sessao.tenantId, atual.id, { active: false });
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "service.disable", "service", atual.id);
    return { service: servico };
  });

  /* ----- Barbeiros ----- */

  rota("GET", "/barbers", async (req) => ({
    barbers: listarBarbeirosAdmin(req.sessao.tenantId),
  }));

  rota("POST", "/barbers", async (req, reply) => {
    exigirGerente(req);
    const body = validar(barbeiroNovoSchema, req.body);
    let barbeiro;
    try {
      barbeiro = criarBarbeiro(req.sessao.tenantId, body);
    } catch (erro) {
      traduzirUnico(erro, "Já existe um agente com esse nome ou e-mail.");
    }
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "barber.create", "barber", barbeiro.id, body);
    return reply.code(201).send({ barber: barbeiro });
  });

  rota("PATCH", "/barbers/:id", async (req) => {
    exigirGerente(req);
    const atual = carregarBarbeiro(req, req.params.id);
    const dados = validar(barbeiroPatchSchema, req.body);
    let barbeiro;
    try {
      barbeiro = atualizarBarbeiro(req.sessao.tenantId, atual.id, dados);
    } catch (erro) {
      traduzirUnico(erro, "Já existe um agente com esse nome ou e-mail.");
    }
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "barber.update", "barber", atual.id, dados);
    return { barber: barbeiro };
  });

  rota("DELETE", "/barbers/:id", async (req) => {
    exigirGerente(req);
    const atual = carregarBarbeiro(req, req.params.id);
    const barbeiro = atualizarBarbeiro(req.sessao.tenantId, atual.id, { active: false });
    auditar(req.sessao.tenantId, `${req.sessao.role}:${req.sessao.email}`, "barber.disable", "barber", atual.id);
    return { barber: barbeiro };
  });

  /* ----- Expediente semanal ----- */

  rota("GET", "/barbers/:id/hours", async (req) => {
    const barbeiro = carregarBarbeiro(req, req.params.id);
    barbeiroAcessivel(req, barbeiro.id);
    return { hours: horariosDoBarbeiro(req.sessao.tenantId, barbeiro.id) };
  });

  rota("PUT", "/barbers/:id/hours", async (req) => {
    const barbeiro = carregarBarbeiro(req, req.params.id);
    barbeiroAcessivel(req, barbeiro.id);
    const body = validar(horasSchema, req.body);

    const vistos = new Set();
    for (const h of body.hours) {
      if (vistos.has(h.weekday)) {
        throw invalido("Cada dia da semana só pode aparecer uma vez.");
      }
      vistos.add(h.weekday);
    }

    substituirHorarios(barbeiro.id, body.hours);
    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "barber.hours",
      "barber",
      barbeiro.id,
      body.hours,
    );
    return { hours: horariosDoBarbeiro(req.sessao.tenantId, barbeiro.id) };
  });

  /* ----- Folgas ----- */

  rota("GET", "/barbers/:id/days-off", async (req) => {
    const barbeiro = carregarBarbeiro(req, req.params.id);
    barbeiroAcessivel(req, barbeiro.id);

    const hoje = agoraNoFuso(req.sessao.timezone).data;
    const de = req.query?.from ?? hoje;
    const ate = req.query?.to ?? somarDias(de, 120);
    if (!dataValida(de) || !dataValida(ate)) {
      throw invalido("Datas inválidas (use AAAA-MM-DD).");
    }
    return { daysOff: listarFolgas(req.sessao.tenantId, barbeiro.id, de, ate) };
  });

  rota("POST", "/barbers/:id/days-off", async (req, reply) => {
    const barbeiro = carregarBarbeiro(req, req.params.id);
    barbeiroAcessivel(req, barbeiro.id);
    const body = validar(folgaSchema, req.body);
    let folga;
    try {
      folga = criarFolga(barbeiro.id, body.date, body.reason ?? null);
    } catch (erro) {
      traduzirUnico(erro, "Esse dia já está marcado como folga.");
    }
    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "barber.dayoff",
      "barber",
      barbeiro.id,
      body,
    );
    return reply.code(201).send({ dayOff: folga });
  });

  rota("DELETE", "/barbers/:id/days-off/:dayId", async (req) => {
    const barbeiro = carregarBarbeiro(req, req.params.id);
    barbeiroAcessivel(req, barbeiro.id);
    const removeu = apagarFolga(barbeiro.id, Number(req.params.dayId));
    if (!removeu) throw naoEncontrado("Folga não encontrada.");
    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "barber.dayoff.remove",
      "barber",
      barbeiro.id,
      { dayOff: Number(req.params.dayId) },
    );
    return { ok: true };
  });

  /* ----- Configurações da loja ----- */

  rota("GET", "/settings", async (req) => {
    const tenant = buscarTenantPorSlug(req.sessao.tenantSlug);
    let tema = {};
    try {
      tema = JSON.parse(tenant.theme_json || "{}");
    } catch {
      tema = {};
    }
    return {
      tenant: {
        name: tenant.name,
        slug: tenant.slug,
        timezone: tenant.timezone,
        phone: tenant.phone,
        address: tenant.address,
        theme: tema,
      },
    };
  });

  rota("PATCH", "/settings", async (req) => {
    exigirGerente(req);
    const body = validar(configSchema, req.body);
    const tenantAtual = buscarTenantPorSlug(req.sessao.tenantSlug);

    const outro = buscarTenantPorSlug(body.slug);
    if (outro && outro.id !== tenantAtual.id) {
      throw conflito("Esse endereço (slug) já está em uso por outra barbearia.");
    }

    let tema = {};
    try {
      tema = JSON.parse(tenantAtual.theme_json || "{}");
    } catch {
      tema = {};
    }

    const atualizado = atualizarTenant(tenantAtual.id, {
      name: body.name,
      slug: body.slug,
      timezone: body.timezone,
      phone: body.phone ?? null,
      address: body.address ?? null,
      theme_json: { ...tema, ...(body.theme ?? {}) },
    });

    auditar(
      req.sessao.tenantId,
      `${req.sessao.role}:${req.sessao.email}`,
      "tenant.update",
      "tenant",
      atualizado.id,
      body,
    );

    return {
      tenant: {
        name: atualizado.name,
        slug: atualizado.slug,
        timezone: atualizado.timezone,
        phone: atualizado.phone,
        address: atualizado.address,
        theme: JSON.parse(atualizado.theme_json || "{}"),
      },
    };
  });
}
