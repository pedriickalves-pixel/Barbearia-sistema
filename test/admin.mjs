/**
 * Teste do painel: login, permissões, catálogo, expediente e folgas.
 * Uso: node test/admin.mjs   (servidor precisa estar rodando)
 */
import Database from "better-sqlite3";

const BASE = process.env.BASE ?? "http://127.0.0.1:3000";
const SUFIXO = Date.now().toString(36).slice(-5);
const CAMINHO_BANCO = process.env.DB_PATH ?? "data/tkbarber.db";

/** payloads_json de auditoria de uma entidade (lê o SQLite local). */
function auditoriaDaEntidade(entity, entityId) {
  const banco = new Database(CAMINHO_BANCO, { readonly: true, fileMustExist: true });
  try {
    return banco
      .prepare(
        `SELECT payload_json AS payload
           FROM audit_log
          WHERE entity = ? AND entity_id = ?
          ORDER BY id`,
      )
      .all(entity, String(entityId))
      .map((linha) => linha.payload ?? "")
      .join("\n");
  } finally {
    banco.close();
  }
}

function definirStatusTenant(slug, status) {
  const banco = new Database(CAMINHO_BANCO);
  try {
    banco.pragma("busy_timeout = 5000");
    banco.prepare("UPDATE tenants SET status = ? WHERE slug = ?").run(status, slug);
  } finally {
    banco.close();
  }
}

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

function extrairCookie(res) {
  const cabecalhos = res.headers.getSetCookie?.() ?? [];
  for (const c of cabecalhos) {
    const m = /^tk_sessao=([^;]+)/.exec(c);
    if (m) return `tk_sessao=${m[1]}`;
  }
  return null;
}

async function api(metodo, caminho, corpo, opcoes = {}) {
  const headers = { ...(opcoes.headers ?? {}) };
  if (corpo) headers["content-type"] = "application/json";
  if (opcoes.cookie) headers.cookie = opcoes.cookie;
  const res = await fetch(BASE + caminho, {
    method: metodo,
    headers,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  let json = null;
  try {
    json = await res.json();
  } catch {
    /* sem corpo */
  }
  return { status: res.status, body: json, cookie: extrairCookie(res) };
}

const admin = (metodo, caminho, corpo, cookie) =>
  api(metodo, caminho, corpo, {
    cookie,
    headers: metodo !== "GET" ? { "x-tk-admin": "1" } : {},
  });

/** Sempre à frente (a partir de amanhã), útil para agendar sem cair no passado. */
function diaFuturoSemana(diaSemana) {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + 1);
  while (d.getDay() !== diaSemana) d.setDate(d.getDate() + 1);
  const p = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

console.log(`\nPainel: ${BASE}\n`);

/* ---------- Login ---------- */
const errado = await api("POST", "/api/admin/login", {
  email: "dono@tkbarber.com",
  password: "senha-errada",
});
checar("senha errada → 401", errado.status === 401, errado);

const login = await api("POST", "/api/admin/login", {
  email: "dono@tkbarber.com",
  password: "tkbarber123",
});
checar(
  "dono entra e recebe cookie",
  login.status === 200 && !!login.cookie && login.body.role === "owner",
  login,
);
const cookieDono = login.cookie;

const semCookie = await api("GET", "/api/admin/me");
checar("sem sessão → 401", semCookie.status === 401, semCookie);

const me = await admin("GET", "/api/admin/me", null, cookieDono);
checar(
  "me devolve tenant e papel",
  me.status === 200 && me.body.tenant.slug === "tk-barber" && me.body.role === "owner",
  me,
);

/* ---------- Serviços ---------- */
const lista = await admin("GET", "/api/admin/services", null, cookieDono);
checar("lista de serviços do painel", lista.status === 200 && lista.body.services.length >= 4, lista.body);

const novo = await admin(
  "POST",
  "/api/admin/services",
  { name: `Teste ${SUFIXO}`, durationMin: 25, priceCents: 2000 },
  cookieDono,
);
checar("cria serviço (201)", novo.status === 201 && !!novo.body.service?.id, novo);
const servicoId = novo.body?.service?.id;

const duplicado = await admin(
  "POST",
  "/api/admin/services",
  { name: `Teste ${SUFIXO}`, durationMin: 25, priceCents: 2000 },
  cookieDono,
);
checar("nome repetido → 409", duplicado.status === 409, duplicado);

const invalido = await admin(
  "POST",
  "/api/admin/services",
  { name: `Curto ${SUFIXO}`, durationMin: 1, priceCents: 2000 },
  cookieDono,
);
checar("duração fora da faixa → 422", invalido.status === 422, invalido);

const semCabecalho = await api("POST", "/api/admin/services", {
  name: `SemCSRF ${SUFIXO}`,
  durationMin: 20,
  priceCents: 1000,
}, { cookie: cookieDono });
checar("mutação sem x-tk-admin → 403", semCabecalho.status === 403, semCabecalho);

const desativado = await admin("DELETE", `/api/admin/services/${servicoId}`, null, cookieDono);
checar(
  "DELETE desativa o serviço",
  desativado.status === 200 && desativado.body.service.active === 0,
  desativado,
);

const publico = await api("GET", "/api/tk-barber/services");
checar(
  "serviço desativado some do site",
  publico.status === 200 && !publico.body.services.some((s) => s.id === servicoId),
  publico.body,
);

const reativado = await admin(
  "PATCH",
  `/api/admin/services/${servicoId}`,
  { active: true, priceCents: 2500 },
  cookieDono,
);
checar(
  "reativa e altera preço",
  reativado.status === 200 && reativado.body.service.active === 1 && reativado.body.service.priceCents === 2500,
  reativado,
);

/* ---------- Barbeiros ---------- */
const barbeiro = await admin(
  "POST",
  "/api/admin/barbers",
  {
    name: `Barbeiro ${SUFIXO}`,
    bio: "Teste automatizado",
    email: `barbeiro-${SUFIXO}@teste.com`,
    password: "barbeiro123",
  },
  cookieDono,
);
checar(
  "cria barbeiro com login (201)",
  barbeiro.status === 201 && !!barbeiro.body.barber?.id && barbeiro.body.barber?.username,
  barbeiro,
);
const barbeiroId = barbeiro.body?.barber?.id;

const auditoriaCriacao = auditoriaDaEntidade("barber", barbeiroId);
checar(
  "auditoria do cadastro não guarda a senha em claro",
  auditoriaCriacao !== null && !auditoriaCriacao.includes("barbeiro123"),
  auditoriaCriacao,
);

const seg = diaFuturoSemana(1);
const ter = diaFuturoSemana(2);

const horas = await admin(
  "PUT",
  `/api/admin/barbers/${barbeiroId}/hours`,
  {
    hours: [
      { weekday: 1, openMin: 540, closeMin: 720 },
      { weekday: 2, openMin: 540, closeMin: 720 },
    ],
  },
  cookieDono,
);
checar(
  "salva expediente (seg e ter, 09–12)",
  horas.status === 200 && horas.body.hours.length === 2,
  horas,
);

const horaInvalida = await admin(
  "PUT",
  `/api/admin/barbers/${barbeiroId}/hours`,
  { hours: [{ weekday: 3, openMin: 720, closeMin: 600 }] },
  cookieDono,
);
checar("fechamento antes da abertura → 422", horaInvalida.status === 422, horaInvalida);

const dispSeg = await api(
  "GET",
  `/api/tk-barber/availability?date=${seg}&services=${servicoId}&barber=${barbeiroId}`,
);
checar(
  "agenda pública respeita o novo expediente",
  dispSeg.status === 200 && dispSeg.body.slots.length > 0,
  dispSeg.body,
);

const folga = await admin(
  "POST",
  `/api/admin/barbers/${barbeiroId}/days-off`,
  { date: ter, reason: "Teste" },
  cookieDono,
);
checar("marca folga (201)", folga.status === 201 && !!folga.body.dayOff?.id, folga);

const folgaRepetida = await admin(
  "POST",
  `/api/admin/barbers/${barbeiroId}/days-off`,
  { date: ter, reason: "De novo" },
  cookieDono,
);
checar("folga repetida → 409", folgaRepetida.status === 409, folgaRepetida);

const dispTer = await api(
  "GET",
  `/api/tk-barber/availability?date=${ter}&services=${servicoId}&barber=${barbeiroId}`,
);
checar(
  "folga zera os horários do dia",
  dispTer.status === 200 && dispTer.body.slots.length === 0,
  dispTer.body,
);

const removeuFolga = await admin(
  "DELETE",
  `/api/admin/barbers/${barbeiroId}/days-off/${folga.body.dayOff.id}`,
  null,
  cookieDono,
);
checar("remove folga", removeuFolga.status === 200, removeuFolga);

/* ---------- Papel barbeiro ---------- */
const loginBarbeiro = await api("POST", "/api/admin/login", {
  email: "tiago@tkbarber.com",
  password: "tkbarber123",
});
checar(
  "barbeiro entra com papel barber",
  loginBarbeiro.status === 200 && loginBarbeiro.body.role === "barber" && loginBarbeiro.body.barber?.id === 1,
  loginBarbeiro,
);
const cookieBarbeiro = loginBarbeiro.cookie;

/* ---------- Login por nome + troca de senha ---------- */
const loginDonoNome = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: "Pedro Henrique",
  password: "tkbarber123",
});
checar(
  "dono entra com nome + barbearia",
  loginDonoNome.status === 200 && loginDonoNome.body.role === "owner",
  loginDonoNome,
);

const loginPorNome = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: `Barbeiro ${SUFIXO}`,
  password: "barbeiro123",
});
checar(
  "barbeiro entra com nome + barbearia",
  loginPorNome.status === 200 &&
    loginPorNome.body.role === "barber" &&
    loginPorNome.body.barber?.id === barbeiroId,
  loginPorNome,
);
const cookieTeste = loginPorNome.cookie;

const tenantErrado = await api("POST", "/api/admin/login", {
  tenant: "barbearia-aurora",
  login: `Barbeiro ${SUFIXO}`,
  password: "barbeiro123",
});
checar("mesmo nome em outra barbearia não entra → 401", tenantErrado.status === 401, tenantErrado);

const senhaErrada = await admin(
  "POST",
  "/api/admin/password",
  { currentPassword: "errada", newPassword: "novaSenha123" },
  cookieTeste,
);
checar("troca de senha com senha atual errada → 403", senhaErrada.status === 403, senhaErrada);

const senhaCurta = await admin(
  "POST",
  "/api/admin/password",
  { currentPassword: "barbeiro123", newPassword: "123" },
  cookieTeste,
);
checar("nova senha curta → 422", senhaCurta.status === 422, senhaCurta);

const trocou = await admin(
  "POST",
  "/api/admin/password",
  { currentPassword: "barbeiro123", newPassword: "novaSenha123" },
  cookieTeste,
);
checar("troca de senha com senha atual correta", trocou.status === 200 && trocou.body.ok, trocou);

const loginAntigo = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: `Barbeiro ${SUFIXO}`,
  password: "barbeiro123",
});
checar("senha antiga deixa de funcionar → 401", loginAntigo.status === 401, loginAntigo);

const loginNovo = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: `Barbeiro ${SUFIXO}`,
  password: "novaSenha123",
});
checar(
  "senha nova funciona e mantém o vínculo",
  loginNovo.status === 200 && loginNovo.body.barber?.id === barbeiroId,
  loginNovo,
);

const editaSemSenha = await admin(
  "PATCH",
  `/api/admin/barbers/${barbeiroId}`,
  { bio: "Bio atualizada" },
  cookieDono,
);
const loginAposEdicao = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: `Barbeiro ${SUFIXO}`,
  password: "novaSenha123",
});
checar(
  "editar barbeiro sem senha mantém a senha atual",
  editaSemSenha.status === 200 && loginAposEdicao.status === 200,
  { edicao: editaSemSenha.status, login: loginAposEdicao.status },
);

const editaComSenha = await admin(
  "PATCH",
  `/api/admin/barbers/${barbeiroId}`,
  { password: "senhaEditada123" },
  cookieDono,
);
const loginEditada = await api("POST", "/api/admin/login", {
  tenant: "tk-barber",
  login: `Barbeiro ${SUFIXO}`,
  password: "senhaEditada123",
});
checar(
  "dono define nova senha pelo cadastro do barbeiro",
  editaComSenha.status === 200 && loginEditada.status === 200,
  { edicao: editaComSenha.status, login: loginEditada.status },
);

const auditoriaSenha = auditoriaDaEntidade("barber", barbeiroId);
checar(
  "auditoria da edição não guarda a senha em claro",
  auditoriaSenha !== null && !auditoriaSenha.includes("senhaEditada123"),
  auditoriaSenha,
);

const barbeiroCriaServico = await admin(
  "POST",
  "/api/admin/services",
  { name: `Proibido ${SUFIXO}`, durationMin: 20, priceCents: 1000 },
  cookieBarbeiro,
);
checar("barbeiro não cria serviço → 403", barbeiroCriaServico.status === 403, barbeiroCriaServico);

const barbeiroLeCatalogo = await admin("GET", "/api/admin/services", null, cookieBarbeiro);
checar("barbeiro lê o catálogo", barbeiroLeCatalogo.status === 200, barbeiroLeCatalogo);

const horarioProprio = await admin(
  "PUT",
  "/api/admin/barbers/1/hours",
  { hours: [{ weekday: 1, openMin: 540, closeMin: 720 }] },
  cookieBarbeiro,
);
checar("barbeiro edita o próprio expediente", horarioProprio.status === 200, horarioProprio);

const horarioAlheio = await admin(
  "PUT",
  "/api/admin/barbers/2/hours",
  { hours: [{ weekday: 1, openMin: 540, closeMin: 720 }] },
  cookieBarbeiro,
);
checar("barbeiro não edita expediente alheio → 403", horarioAlheio.status === 403, horarioAlheio);

const barbeiroEditaLoja = await admin(
  "PATCH",
  "/api/admin/settings",
  { name: "Hack", slug: "hack", timezone: "America/Recife" },
  cookieBarbeiro,
);
checar("barbeiro não altera a loja → 403", barbeiroEditaLoja.status === 403, barbeiroEditaLoja);

/* ---------- Agenda do painel ---------- */
const diaAgenda = diaFuturoSemana(1); // próxima segunda (o barbeiro de teste atende)
const dispAgenda = await api(
  "GET",
  `/api/tk-barber/availability?date=${diaAgenda}&services=${servicoId}&barber=${barbeiroId}`,
);
checar(
  "há horário livre para o teste da agenda",
  dispAgenda.status === 200 && dispAgenda.body.slots.length > 0,
  dispAgenda.body,
);
const slotAgenda = dispAgenda.body?.slots?.at(-1);

const criadoAgenda = await api("POST", "/api/tk-barber/bookings", {
  serviceIds: [servicoId],
  barberId: barbeiroId,
  date: diaAgenda,
  startMin: slotAgenda?.startMin,
  name: `Cliente Agenda ${SUFIXO}`,
  phone: "81999990000",
  idempotencyKey: `agenda-${SUFIXO}`,
});
checar(
  "agendamento criado para a agenda",
  criadoAgenda.status === 201 && !!criadoAgenda.body.code,
  criadoAgenda,
);
const codigoAgenda = criadoAgenda.body?.code;

const agendaDono = await admin(
  "GET",
  `/api/admin/bookings?from=${diaAgenda}&to=${diaAgenda}&status=confirmed`,
  null,
  cookieDono,
);
const alvo = agendaDono.body?.bookings?.find((b) => b.code === codigoAgenda);
checar("dono vê o agendamento na agenda", agendaDono.status === 200 && !!alvo, agendaDono.body);
checar(
  "agenda traz cliente, barbeiro e serviços",
  alvo?.customer?.phone === "81999990000" &&
    alvo?.barber?.id === barbeiroId &&
    alvo?.services?.length === 1 &&
    alvo?.start === slotAgenda?.start,
  alvo,
);

const agendaTiago = await admin(
  "GET",
  `/api/admin/bookings?from=${diaAgenda}&to=${diaAgenda}`,
  null,
  cookieBarbeiro,
);
checar(
  "barbeiro não vê agenda alheia",
  agendaTiago.status === 200 &&
    !agendaTiago.body.bookings.some((b) => b.code === codigoAgenda),
  agendaTiago.body,
);

const cancelaAlheio = await admin(
  "POST",
  `/api/admin/bookings/${alvo?.id}/cancel`,
  null,
  cookieBarbeiro,
);
checar("barbeiro não cancela agendamento alheio → 403", cancelaAlheio.status === 403, cancelaAlheio);

const agendaFiltro = await admin(
  "GET",
  `/api/admin/bookings?from=${diaAgenda}&to=${diaAgenda}&barberId=1`,
  null,
  cookieDono,
);
checar(
  "filtro por barbeiro funciona",
  agendaFiltro.status === 200 &&
    !agendaFiltro.body.bookings.some((b) => b.code === codigoAgenda),
  agendaFiltro.body,
);

const agendaDataRuim = await admin("GET", "/api/admin/bookings?from=2026-13-40", null, cookieDono);
checar("data inválida na agenda → 422", agendaDataRuim.status === 422, agendaDataRuim);

const cancelaDono = await admin(
  "POST",
  `/api/admin/bookings/${alvo?.id}/cancel`,
  null,
  cookieDono,
);
checar(
  "dono cancela pelo painel",
  cancelaDono.status === 200 && cancelaDono.body.booking.status === "cancelled",
  cancelaDono,
);

const cancelaDeNovo = await admin(
  "POST",
  `/api/admin/bookings/${alvo?.id}/cancel`,
  null,
  cookieDono,
);
checar("cancelar de novo pelo painel → 409", cancelaDeNovo.status === 409, cancelaDeNovo);

/* ---------- Isolamento entre barbearias ---------- */
const loginAurora = await api("POST", "/api/admin/login", {
  email: "dono@aurora.com",
  password: "aurora123",
});
checar("dono da Aurora entra", loginAurora.status === 200, loginAurora);
const cookieAurora = loginAurora.cookie;

const servicoDeOutro = await admin(
  "PATCH",
  `/api/admin/services/${servicoId}`,
  { name: "Invadido" },
  cookieAurora,
);
checar("serviço de outra barbearia → 404", servicoDeOutro.status === 404, servicoDeOutro);

const barbeiroDeOutro = await admin(
  "PUT",
  `/api/admin/barbers/${barbeiroId}/hours`,
  { hours: [{ weekday: 1, openMin: 540, closeMin: 600 }] },
  cookieAurora,
);
checar("expediente de outra barbearia → 404", barbeiroDeOutro.status === 404, barbeiroDeOutro);

/* ---------- Configurações ---------- */
const config = await admin("GET", "/api/admin/settings", null, cookieDono);
checar(
  "settings devolve a loja",
  config.status === 200 && config.body.tenant.slug === "tk-barber",
  config,
);

const slugEmUso = await admin(
  "PATCH",
  "/api/admin/settings",
  { name: "TK BARBER", slug: "barbearia-aurora", timezone: "America/Recife" },
  cookieDono,
);
checar("slug de outra loja → 409", slugEmUso.status === 409, slugEmUso);

const fusoInvalido = await admin(
  "PATCH",
  "/api/admin/settings",
  { name: "TK BARBER", slug: "tk-barber", timezone: "Marte/Olympus" },
  cookieDono,
);
checar("fuso horário inválido → 422", fusoInvalido.status === 422, fusoInvalido);

const configOk = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    phone: "(81) 99999-0000",
    address: "Recife · PE",
    theme: { accent: "#c8923a" },
  },
  cookieDono,
);
checar("salva configurações", configOk.status === 200 && configOk.body.tenant.slug === "tk-barber", configOk);

const configCores = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    theme: {
      accent: "#c8923a",
      accentInk: "#1a1408",
      bg: "#101010",
      surface: "#181818",
      surface2: "#202020",
      line: "#303030",
      text: "#f0f0f0",
      muted: "#909090",
      hover: "#a04abf",
      danger: "#d9694f",
      ok: "#6fbf73",
    },
  },
  cookieDono,
);
const publicoCores = await api("GET", "/api/tk-barber");
checar(
  "salva todas as cores do tema",
  configCores.status === 200 &&
    configCores.body.tenant.theme?.bg === "#101010" &&
    configCores.body.tenant.theme?.surface === "#181818" &&
    configCores.body.tenant.theme?.surface2 === "#202020" &&
    configCores.body.tenant.theme?.line === "#303030" &&
    configCores.body.tenant.theme?.text === "#f0f0f0" &&
    configCores.body.tenant.theme?.muted === "#909090" &&
    configCores.body.tenant.theme?.hover === "#a04abf" &&
    configCores.body.tenant.theme?.danger === "#d9694f" &&
    configCores.body.tenant.theme?.ok === "#6fbf73" &&
    publicoCores.body.theme?.bg === "#101010" &&
    publicoCores.body.theme?.surface === "#181818" &&
    publicoCores.body.theme?.surface2 === "#202020" &&
    publicoCores.body.theme?.line === "#303030" &&
    publicoCores.body.theme?.text === "#f0f0f0" &&
    publicoCores.body.theme?.muted === "#909090" &&
    publicoCores.body.theme?.hover === "#a04abf" &&
    publicoCores.body.theme?.danger === "#d9694f" &&
    publicoCores.body.theme?.ok === "#6fbf73",
  { config: configCores, publico: publicoCores },
);

const logoDemo =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

const configLogo = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    theme: { accent: "#c8923a", logo: logoDemo, agentLabel: "Barbeiro" },
  },
  cookieDono,
);
checar(
  "salva logo e termo do profissional",
  configLogo.status === 200 &&
    configLogo.body.tenant.theme?.logo === logoDemo &&
    configLogo.body.tenant.theme?.agentLabel === "Barbeiro",
  configLogo,
);

const publicoComLogo = await api("GET", "/api/tk-barber");
checar(
  "site público recebe logo e termo",
  publicoComLogo.status === 200 &&
    publicoComLogo.body.theme?.logo === logoDemo &&
    publicoComLogo.body.theme?.agentLabel === "Barbeiro",
  publicoComLogo,
);

const logoInvalida = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    theme: { logo: "data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=" },
  },
  cookieDono,
);
checar("logo em formato não permitido → 422", logoInvalida.status === 422, logoInvalida);

const termoInvalido = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    theme: { agentLabel: "x" },
  },
  cookieDono,
);
checar("termo do profissional muito curto → 422", termoInvalido.status === 422, termoInvalido);

const configSemLogo = await admin(
  "PATCH",
  "/api/admin/settings",
  {
    name: "TK BARBER",
    slug: "tk-barber",
    timezone: "America/Recife",
    theme: { accent: "#c8923a", logo: null, agentLabel: null },
  },
  cookieDono,
);
const publicoSemLogo = await api("GET", "/api/tk-barber");
checar(
  "remove logo e volta ao termo padrão",
  configSemLogo.status === 200 &&
    configSemLogo.body.tenant.theme?.logo == null &&
    configSemLogo.body.tenant.theme?.agentLabel == null &&
    publicoSemLogo.body.theme?.logo === undefined &&
    publicoSemLogo.body.theme?.agentLabel === undefined,
  { config: configSemLogo, publico: publicoSemLogo },
);

/* ---------- Logout ---------- */
const saiu = await admin("POST", "/api/admin/logout", null, cookieDono);
checar("logout responde ok", saiu.status === 200, saiu);

const depoisSaiu = await api("GET", "/api/admin/me", null, { cookie: cookieDono });
checar("sessão revogada após logout → 401", depoisSaiu.status === 401, depoisSaiu);

/* ---------- Barbearia suspensa invalida a sessão ---------- */
const loginAuroraSuspensa = await api("POST", "/api/admin/login", {
  email: "dono@aurora.com",
  password: "aurora123",
});
const cookieAuroraSuspensa = loginAuroraSuspensa.cookie;
try {
  definirStatusTenant("barbearia-aurora", "suspended");
  const meSuspenso = await api("GET", "/api/admin/me", null, {
    cookie: cookieAuroraSuspensa,
  });
  checar("barbearia suspensa derruba a sessão → 401", meSuspenso.status === 401, meSuspenso);
} finally {
  definirStatusTenant("barbearia-aurora", "active");
}
const meReativado = await api("GET", "/api/admin/me", null, {
  cookie: cookieAuroraSuspensa,
});
checar("sessão volta após reativar a barbearia", meReativado.status === 200, meReativado);

console.log(`\n${total - falhas}/${total} verificações passaram.`);
if (falhas) {
  console.log(`❌ ${falhas} falha(s).`);
  process.exit(1);
}
console.log("✅ painel ok.\n");
