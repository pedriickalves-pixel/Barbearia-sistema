/**
 * Teste de fumaça da API pública.
 * Uso: node test/smoke.mjs   (servidor precisa estar rodando)
 */
import { randomUUID } from "node:crypto";

const BASE = process.env.BASE ?? "http://127.0.0.1:3000";
const TELEFONE = "81999990000";

/** Próximo dia da semana (sempre no futuro), no formato AAAA-MM-DD. */
function proximoDiaDaSemana(diaSemana) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== diaSemana) d.setDate(d.getDate() + 1);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

const DATA = process.env.DATA_TESTE ?? proximoDiaDaSemana(5); // próxima sexta
const DOMINGO = proximoDiaDaSemana(0); // próximo domingo (todos de folga)

let falhas = 0;
let total = 0;

function checar(nome, condicao, extra) {
  total++;
  if (condicao) {
    console.log(`  ok   ${nome}`);
  } else {
    falhas++;
    console.log(`  FALHA ${nome}`);
    if (extra !== undefined) console.log("        →", JSON.stringify(extra));
  }
}

async function api(metodo, caminho, corpo) {
  const res = await fetch(BASE + caminho, {
    method: metodo,
    headers: corpo ? { "content-type": "application/json" } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* resposta sem corpo */
  }
  return { status: res.status, body: json };
}

console.log(`\nAPI: ${BASE}\n`);

/* ---------- Saúde e identidade ---------- */
const health = await api("GET", "/health");
checar("health responde ok", health.status === 200 && health.body.ok === true, health);

const tenant = await api("GET", "/api/tk-barber");
checar(
  "tenant público",
  tenant.status === 200 && tenant.body.slug === "tk-barber",
  tenant,
);

const inexistente = await api("GET", "/api/nao-existe/services");
checar("tenant inexistente → 404", inexistente.status === 404, inexistente);

/* ---------- Catálogo ---------- */
const servicos = await api("GET", "/api/tk-barber/services");
checar(
  "4 serviços da TK",
  servicos.status === 200 && servicos.body.services.length === 4,
  servicos.body,
);

const barbeiros = await api("GET", "/api/tk-barber/barbers");
checar(
  "3 barbeiros da TK",
  barbeiros.status === 200 && barbeiros.body.barbers.length === 3,
  barbeiros.body,
);

/* ---------- Isolamento multi-tenant ---------- */
const aurora = await api("GET", "/api/barbearia-aurora/services");
checar(
  "Aurora tem catálogo próprio (2 serviços)",
  aurora.status === 200 && aurora.body.services.length === 2,
  aurora.body,
);

const cruzado = await api("POST", "/api/barbearia-aurora/bookings", {
  serviceIds: [1], // serviço da TK, não da Aurora
  barberId: "any",
  date: DATA,
  startMin: 600,
  name: "Teste Cruzado",
  phone: TELEFONE,
});
checar("serviço de outro tenant → 422", cruzado.status === 422, cruzado);

/* ---------- Disponibilidade ---------- */
const ids = servicos.body.services.slice(0, 2).map((s) => s.id);
const disp = await api(
  "GET",
  `/api/tk-barber/availability?date=${DATA}&services=${ids.join(",")}&barber=1`,
);
checar(
  "disponibilidade com horários",
  disp.status === 200 && disp.body.slots.length > 0,
  disp.body,
);
checar(
  "duração somada no servidor (70 min)",
  disp.body.durationMin === 70,
  disp.body,
);

const fechado = await api(
  "GET",
  `/api/tk-barber/availability?date=${DOMINGO}&services=${ids.join(",")}`,
);
checar("domingo (todos de folga) → 0 slots", fechado.status === 200 && fechado.body.slots.length === 0, fechado.body);

/* ---------- Criação ---------- */
const slot1 = disp.body.slots[0];
const chave = randomUUID();
const criado = await api("POST", "/api/tk-barber/bookings", {
  serviceIds: ids,
  barberId: 1,
  date: DATA,
  startMin: slot1.startMin,
  name: "Teste Smoke",
  phone: TELEFONE,
  idempotencyKey: chave,
});
checar("agendamento criado (201)", criado.status === 201 && !!criado.body.code, criado);
const codigo = criado.body?.code;

const repetido = await api("POST", "/api/tk-barber/bookings", {
  serviceIds: ids,
  barberId: 1,
  date: DATA,
  startMin: slot1.startMin,
  name: "Outro Cliente",
  phone: "81988887777",
  idempotencyKey: randomUUID(),
});
checar("mesmo horário, outro cliente → 409", repetido.status === 409, repetido);

const idem = await api("POST", "/api/tk-barber/bookings", {
  serviceIds: ids,
  barberId: 1,
  date: DATA,
  startMin: slot1.startMin,
  name: "Teste Smoke",
  phone: TELEFONE,
  idempotencyKey: chave,
});
checar(
  "mesma idempotency-key → mesmo código (200)",
  idem.status === 200 && idem.body.code === codigo,
  idem,
);

const telefoneRuim = await api("POST", "/api/tk-barber/bookings", {
  serviceIds: ids,
  barberId: 1,
  date: DATA,
  startMin: slot1.startMin + 600,
  name: "Teste",
  phone: "123",
});
checar("telefone inválido → 422", telefoneRuim.status === 422, telefoneRuim);

/* ---------- Consulta ---------- */
const consulta = await api(
  "GET",
  `/api/tk-barber/bookings/${codigo}?phone=${TELEFONE}`,
);
checar(
  "consulta por código + telefone",
  consulta.status === 200 && consulta.body.code === codigo,
  consulta,
);

const consultaErrada = await api(
  "GET",
  `/api/tk-barber/bookings/${codigo}?phone=81000000000`,
);
checar("telefone errado → 403", consultaErrada.status === 403, consultaErrada);

const porTelefone = await api("GET", `/api/tk-barber/bookings?phone=${TELEFONE}`);
checar(
  "consulta só por telefone lista o agendamento",
  porTelefone.status === 200 &&
    porTelefone.body.bookings.some((b) => b.code === codigo),
  porTelefone.body,
);

const soCodigo = await api("GET", `/api/tk-barber/bookings/${codigo}`);
checar(
  "consulta só por código",
  soCodigo.status === 200 && soCodigo.body.code === codigo,
  soCodigo,
);

const telefoneInvalido = await api("GET", "/api/tk-barber/bookings?phone=123");
checar("busca por telefone inválido → 422", telefoneInvalido.status === 422, telefoneInvalido);

/* ---------- Reagendamento ---------- */
const disp2 = await api(
  "GET",
  `/api/tk-barber/availability?date=${DATA}&services=${ids.join(",")}&barber=1`,
);
const alternativo = disp2.body.slots.find((s) => s.startMin !== slot1.startMin);
const remarcado = await api("PATCH", `/api/tk-barber/bookings/${codigo}`, {
  phone: TELEFONE,
  date: DATA,
  startMin: alternativo.startMin,
});
checar(
  "reagendado para outro horário",
  remarcado.status === 200 && remarcado.body.startMin === alternativo.startMin,
  remarcado,
);

/* ---------- Cancelamento ---------- */
const cancelado = await api(
  "POST",
  `/api/tk-barber/bookings/${codigo}/cancel`,
  { phone: TELEFONE },
);
checar(
  "cancelado",
  cancelado.status === 200 && cancelado.body.status === "cancelled",
  cancelado,
);

const cancelarDeNovo = await api(
  "POST",
  `/api/tk-barber/bookings/${codigo}/cancel`,
  { phone: TELEFONE },
);
checar("cancelar duas vezes → 409", cancelarDeNovo.status === 409, cancelarDeNovo);

console.log(`\n${total - falhas}/${total} verificações passaram.`);
if (falhas) {
  console.log(`❌ ${falhas} falha(s).`);
  process.exit(1);
}
console.log("✅ tudo certo.\n");
