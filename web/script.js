/* =========================================================
   TK BARBER · frontend ligado à API
   - identifica a barbearia pelo slug (?barbearia=tk-barber)
   - catálogo, equipe e disponibilidade vêm do servidor
   - criação/remarcação/cancelamento com fetch
   ========================================================= */

const SLUG = new URLSearchParams(location.search).get("barbearia") || "tk-barber";
const API = `/api/${encodeURIComponent(SLUG)}`;
const SESSION_KEY = `tkbarber:sessao:${SLUG}`;

const state = {
  tenant: null,
  services: [],
  barbers: [],
  selected: new Set(),   // ids de serviços escolhidos
  barber: "any",         // "any" ou id numérico
  date: null,
  time: null,
  slots: [],
  editing: null,         // agendamento sendo remarcado
  idemKey: null,
  carregando: false,
  seq: 0,
};

let bookings = []; // agendamentos desta sessão/aba

/* ---------- Utilidades ---------- */
const $ = (id) => document.getElementById(id);
let termoProfissional = "Profissional";
const termo = () => termoProfissional || "Profissional";
const termoMin = () => {
  const t = termo();
  return t.charAt(0).toLowerCase() + t.slice(1);
};
function aplicarTermo() {
  const rotulo = $("rotuloProfissional");
  if (rotulo) rotulo.textContent = termo();
  const dica = $("dicaProfissional");
  if (dica) dica.textContent = `Escolha um ${termoMin()} ou deixe com a gente.`;
  const coluna = $("dtProfissional");
  if (coluna) coluna.textContent = termo();
}
const el = (tag, cls, texto) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texto !== undefined) e.textContent = texto;
  return e;
};
const pad = (n) => String(n).padStart(2, "0");
const brl = (centavos) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" })
    .format(centavos / 100)
    .replace(",00", "");
const hhmm = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseISO = (s) => {
  const [a, m, d] = s.split("-").map(Number);
  return new Date(a, m - 1, d);
};
const WD = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const longDate = (s) => {
  const d = parseISO(s);
  return `${WD[d.getDay()]}, ${pad(d.getDate())}/${pad(d.getMonth() + 1)}`;
};
const digitos = (v) => String(v ?? "").replace(/\D/g, "");

async function api(metodo, caminho, corpo) {
  const res = await fetch(API + caminho, {
    method: metodo,
    headers: corpo ? { "content-type": "application/json" } : undefined,
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  const dados = await res.json().catch(() => null);
  if (!res.ok) {
    const erro = new Error(dados?.message || "Não foi possível concluir. Tente de novo.");
    erro.status = res.status;
    erro.code = dados?.error;
    throw erro;
  }
  return dados;
}

/* ---------- Estado derivado ---------- */
const candidatos = () =>
  state.barber === "any"
    ? state.barbers
    : state.barbers.filter((b) => b.id === state.barber);

function totais() {
  const lista = state.services.filter((s) => state.selected.has(s.id));
  return {
    lista,
    dur: lista.reduce((a, s) => a + s.durationMin, 0),
    preco: lista.reduce((a, s) => a + s.priceCents, 0),
  };
}

function diasAbertos(n = 14) {
  const saida = [];
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  while (saida.length < n) {
    const dia = d.getDay();
    if (candidatos().some((b) => b.hours && b.hours[dia])) saida.push(iso(d));
    d.setDate(d.getDate() + 1);
  }
  return saida;
}

function expedienteDoBarbeiro(b) {
  const valores = Object.values(b.hours ?? {});
  if (!valores.length) return null;
  const abre = Math.min(...valores.map((h) => h.openMin));
  const fecha = Math.max(...valores.map((h) => h.closeMin));
  return `${hhmm(abre)}–${hhmm(fecha)}`;
}

function folgasDoBarbeiro(b) {
  const nomes = [];
  for (let dia = 0; dia <= 6; dia++) {
    if (!b.hours || !b.hours[dia]) nomes.push(WD[dia]);
  }
  return nomes.length ? nomes.join(", ") : "—";
}

/* ---------- Tema ---------- */
function aplicarTema(tema = {}) {
  const raiz = document.documentElement.style;
  const variaveis = {
    bg: "--bg",
    surface: "--surface",
    surface2: "--surface2",
    line: "--line",
    text: "--text",
    muted: "--muted",
    accent: "--accent",
    accentInk: "--accent-ink",
    hover: "--hover",
    danger: "--danger",
    ok: "--ok",
  };
  for (const [chave, variavel] of Object.entries(variaveis)) {
    if (tema[chave]) raiz.setProperty(variavel, tema[chave]);
  }
}

function renderMarca(nome, logo) {
  const alvo = document.getElementById("marca") ?? document.querySelector(".brand");
  if (!alvo) return;
  alvo.replaceChildren();
  if (logo) {
    const img = document.createElement("img");
    img.className = "logoMarca";
    img.src = logo;
    img.alt = nome;
    alvo.classList.add("comLogo");
    alvo.append(img);
    return;
  }
  alvo.classList.remove("comLogo");
  const partes = String(nome).trim().split(/\s+/);
  partes.forEach((parte, i) => {
    if (i) alvo.append(el("span", "", "·"));
    alvo.append(document.createTextNode(parte));
  });
}

/* ---------- Telas ---------- */
function renderServicos() {
  const caixa = $("svcList");
  caixa.replaceChildren();
  if (!state.services.length) {
    caixa.append(el("p", "msg", "Nenhum serviço cadastrado nesta barbearia."));
    return;
  }
  for (const s of state.services) {
    const b = el("button", "opt");
    b.type = "button";
    b.setAttribute("aria-pressed", state.selected.has(s.id));
    const linha = el("span", "row");
    linha.append(el("b", "", s.name), el("span", "price", brl(s.priceCents)));
    b.append(linha, el("small", "", `${s.durationMin} min`));
    b.onclick = () => {
      if (state.selected.has(s.id)) state.selected.delete(s.id);
      else state.selected.add(s.id);
      state.time = null;
      state.idemKey = null;
      refresh();
      carregarHorarios();
    };
    caixa.append(b);
  }
}

function renderBarbeiros() {
  const caixa = $("barList");
  caixa.replaceChildren();

  const qualquer = {
    id: "any",
    name: `Qualquer ${termoMin()}`,
    bio: "O primeiro horário livre vale",
    ini: "TK",
    dias: "Equipe completa",
  };

  const cartoes = [qualquer].concat(
    state.barbers.map((b) => ({
      id: b.id,
      name: b.name,
      bio: b.bio || "",
      ini: b.name[0],
      dias: `Folga: ${folgasDoBarbeiro(b)} · ${expedienteDoBarbeiro(b) ?? "sem expediente"}`,
    })),
  );

  for (const b of cartoes) {
    const btn = el("button", "opt");
    btn.type = "button";
    btn.setAttribute("aria-pressed", state.barber === b.id);
    btn.append(
      el("span", "mono", b.ini),
      el("b", "", b.name),
      el("small", "", b.bio),
      el("span", "tag", b.dias),
    );
    btn.onclick = () => {
      if (state.barber === b.id) return;
      state.barber = b.id;
      state.time = null;
      state.idemKey = null;
      refresh();
      carregarHorarios();
    };
    caixa.append(btn);
  }
}

function renderDias() {
  const caixa = $("dayList");
  caixa.replaceChildren();
  for (const d of diasAbertos()) {
    const dt = parseISO(d);
    const btn = el("button", "day");
    btn.type = "button";
    btn.setAttribute("aria-pressed", state.date === d);
    btn.append(el("span", "", WD[dt.getDay()]), el("b", "", pad(dt.getDate())));
    btn.onclick = () => {
      state.date = d;
      state.time = null;
      state.idemKey = null;
      refresh();
      carregarHorarios();
    };
    caixa.append(btn);
  }
}

function renderHorarios() {
  const caixa = $("slotList");
  const msg = $("slotMsg");
  caixa.replaceChildren();
  msg.textContent = "";

  const { dur } = totais();
  if (!dur) {
    msg.textContent = "Escolha ao menos um serviço para ver os horários.";
    return;
  }
  if (!state.date) {
    msg.textContent = "Escolha o dia.";
    return;
  }
  if (state.carregando) {
    msg.textContent = "Buscando horários…";
    return;
  }
  if (!state.slots.length) {
    msg.textContent =
      `Sem horários neste dia para essa duração. Tente outro dia ou ${termoMin()}.`;
    return;
  }
  for (const slot of state.slots) {
    const btn = el("button", "slot", slot.start);
    btn.type = "button";
    btn.setAttribute("aria-pressed", state.time === slot.startMin);
    btn.onclick = () => {
      state.time = slot.startMin;
      renderHorarios();
      renderResumo();
    };
    caixa.append(btn);
  }
}

function renderResumo() {
  const { lista, dur, preco } = totais();
  const barbeiro =
    state.barber === "any"
      ? "Qualquer disponível"
      : (state.barbers.find((b) => b.id === state.barber)?.name ?? "—");

  $("sSvc").textContent = lista.length ? lista.map((s) => s.name).join(" + ") : "—";
  $("sDur").textContent = dur ? `${dur} min` : "—";
  $("sBar").textContent = barbeiro;
  $("sDate").textContent = state.date ? longDate(state.date) : "—";
  $("sTime").textContent = state.time !== null ? hhmm(state.time) : "—";
  $("sTotal").textContent = brl(preco);
  $("barTotal").textContent = brl(preco);
  $("barDur").textContent = `${dur} min`;
  $("confirmBtn").disabled = !(dur && state.date && state.time !== null);
  $("confirmBtn").textContent = state.editing
    ? "Salvar novo horário"
    : "Confirmar agendamento";
  $("cancelEdit").hidden = !state.editing;
}

function renderAgendamentos() {
  const caixa = $("bkList");
  caixa.replaceChildren();
  if (!bookings.length) {
    caixa.append(el("p", "msg", "Nenhum agendamento ainda."));
    return;
  }
  const ordenados = [...bookings].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startMin - b.startMin,
  );
  for (const k of ordenados) {
    const card = el("div", "bk");
    const info = el("div");
    info.append(
      el("b", "", `${k.code} · ${longDate(k.date)} às ${k.start}`),
      el(
        "p",
        "",
        `${k.services.map((s) => s.name).join(" + ")} · ${k.durationMin} min · ${brl(k.totalCents)}`,
      ),
      el("p", "", `${termo()}: ${k.barber.name} · ${k.customer.name} · ${k.customer.phone}`),
    );
    const acoes = el("div", "acts");
    const remarcar = el("button", "", "Reagendar");
    const cancelar = el("button", "del", "Cancelar");
    remarcar.onclick = () => iniciarRemarcacao(k);
    cancelar.onclick = () => cancelarAgendamento(k);
    acoes.append(remarcar, cancelar);
    card.append(info, acoes);
    caixa.append(card);
  }
}

function refresh() {
  renderServicos();
  renderBarbeiros();
  renderDias();
  renderResumo();
  renderAgendamentos();
}

/* ---------- Disponibilidade (API) ---------- */
async function carregarHorarios() {
  const token = ++state.seq;
  state.slots = [];

  if (!state.selected.size || !state.date) {
    state.carregando = false;
    renderHorarios();
    return;
  }

  state.carregando = true;
  renderHorarios();

  try {
    const qs = new URLSearchParams({
      date: state.date,
      services: [...state.selected].join(","),
      barber: state.barber === "any" ? "any" : String(state.barber),
    });
    const dados = await api("GET", `/availability?${qs}`);
    if (token !== state.seq) return;
    state.slots = dados.slots;
  } catch (erro) {
    if (token !== state.seq) return;
    $("slotMsg").textContent = erro.message;
    state.slots = [];
  } finally {
    if (token === state.seq) {
      state.carregando = false;
      renderHorarios();
    }
  }
}

/* ---------- Ações ---------- */
function resetForm() {
  state.selected.clear();
  state.barber = "any";
  state.date = null;
  state.time = null;
  state.editing = null;
  state.idemKey = null;
  state.slots = [];
  $("fName").value = "";
  $("fPhone").value = "";
  $("formErr").textContent = "";
  refresh();
}

function iniciarRemarcacao(agendamento) {
  state.editing = agendamento;
  state.selected = new Set(agendamento.services.map((s) => s.id));
  state.barber = agendamento.barber.id;
  state.date = agendamento.date;
  state.time = null;
  state.idemKey = null;
  $("fName").value = agendamento.customer.name;
  $("fPhone").value = agendamento.customer.phone;
  $("formErr").textContent = "";
  refresh();
  carregarHorarios();
  document.getElementById("data").scrollIntoView({ behavior: "smooth" });
}

async function cancelarAgendamento(agendamento) {
  const ok = window.confirm(
    `Cancelar o agendamento ${agendamento.code} de ${longDate(agendamento.date)} às ${agendamento.start}?`,
  );
  if (!ok) return;
  try {
    await api("POST", `/bookings/${agendamento.code}/cancel`, {
      phone: agendamento.customer.phone,
    });
    bookings = bookings.filter((b) => b.code !== agendamento.code);
    if (state.editing?.code === agendamento.code) resetForm();
    else refresh();
    gravarSessao();
    carregarHorarios();
  } catch (erro) {
    window.alert(erro.message);
  }
}

async function confirmarAgendamento() {
  const erro = $("formErr");
  const nome = $("fName").value.trim();
  const telefone = digitos($("fPhone").value);

  if (nome.length < 2) {
    erro.textContent = "Informe seu nome.";
    $("fName").focus();
    return;
  }
  if (telefone.length < 10 || telefone.length > 11) {
    erro.textContent = "Informe um WhatsApp com DDD.";
    $("fPhone").focus();
    return;
  }
  erro.textContent = "";
  $("confirmBtn").disabled = true;

  state.idemKey ??= crypto.randomUUID();

  try {
    let registro;
    if (state.editing) {
      registro = await api("PATCH", `/bookings/${state.editing.code}`, {
        phone: telefone,
        date: state.date,
        startMin: state.time,
        barberId: state.barber === "any" ? "any" : state.barber,
      });
    } else {
      registro = await api("POST", "/bookings", {
        serviceIds: [...state.selected],
        barberId: state.barber === "any" ? "any" : state.barber,
        date: state.date,
        startMin: state.time,
        name: nome,
        phone: telefone,
        idempotencyKey: state.idemKey,
      });
    }

    upsertSessao(registro);
    mostrarSucesso(registro);
    resetForm();
    gravarSessao();
    carregarHorarios();
  } catch (falha) {
    if (falha.status === 409) {
      state.time = null;
      state.idemKey = null;
      await carregarHorarios();
    }
    erro.textContent = falha.message;
    renderResumo();
  }
}

/* ---------- Sucesso + WhatsApp ---------- */
function mostrarSucesso(registro) {
  $("okCode").textContent = registro.code;
  $("okText").textContent =
    `${registro.services.map((s) => s.name).join(" + ")} com ${registro.barber.name}, ` +
    `${longDate(registro.date)} às ${registro.start}. Total ${brl(registro.totalCents)}. ` +
    `Até lá, ${registro.customer.name.split(" ")[0]}.`;

  const wa = $("okWa");
  const telefoneLoja = digitos(state.tenant?.phone);
  if (wa && telefoneLoja) {
    const mensagem =
      `Olá! Agendei pelo site: ${registro.code} — ` +
      `${registro.services.map((s) => s.name).join(" + ")} em ` +
      `${longDate(registro.date)} às ${registro.start}, com ${registro.barber.name}. ` +
      `Meu nome é ${registro.customer.name}.`;
    wa.href = `https://wa.me/${telefoneLoja}?text=${encodeURIComponent(mensagem)}`;
    wa.hidden = false;
  } else if (wa) {
    wa.hidden = true;
  }

  $("okDlg").showModal();
}

/* ---------- Consulta por código ou telefone ---------- */
$("consultaForm").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const codigo = $("cCode").value.trim().toUpperCase();
  const telefone = digitos($("cPhone").value);
  const erro = $("cErro");
  const caixa = $("cResultado");
  erro.textContent = "";

  if (!codigo && !telefone) {
    return (erro.textContent = "Informe o código ou o WhatsApp do agendamento.");
  }
  if (telefone && (telefone.length < 10 || telefone.length > 11)) {
    return (erro.textContent = "Informe um WhatsApp válido com DDD.");
  }

  const botao = $("cBuscar");
  botao.disabled = true;
  botao.textContent = "Buscando…";
  caixa.replaceChildren();
  try {
    if (codigo) {
      const sufixo = telefone ? `?phone=${telefone}` : "";
      const registro = await api(
        "GET",
        `/bookings/${encodeURIComponent(codigo)}${sufixo}`,
      );
      guardarNaSessao([registro]);
      renderConsultas([registro], { podeGerenciar: Boolean(telefone) });
    } else {
      const { bookings: encontrados } = await api("GET", `/bookings?phone=${telefone}`);
      guardarNaSessao(encontrados);
      renderConsultas(encontrados, { podeGerenciar: true });
    }
  } catch (falha) {
    erro.textContent =
      falha.status === 403
        ? "O telefone não confere com esse código."
        : falha.message;
  } finally {
    botao.disabled = false;
    botao.textContent = "Consultar";
  }
});

function guardarNaSessao(lista) {
  let mudou = false;
  for (const registro of lista) {
    if (registro.status !== "confirmed") continue;
    upsertSessao(registro);
    mudou = true;
  }
  if (mudou) {
    gravarSessao();
    renderAgendamentos();
  }
}

function renderConsultas(lista, { podeGerenciar }) {
  const caixa = $("cResultado");
  caixa.replaceChildren();
  if (!lista.length) {
    caixa.append(el("p", "msg", "Nenhum agendamento encontrado para esse WhatsApp."));
    return;
  }
  const ativo = (x) => (x.status === "confirmed" ? 0 : 1);
  const ordenados = [...lista].sort(
    (a, b) => ativo(a) - ativo(b) || a.date.localeCompare(b.date) || a.startMin - b.startMin,
  );
  for (const k of ordenados) caixa.append(cardConsulta(k, podeGerenciar));
}

function cardConsulta(k, podeGerenciar) {
  const ativo = k.status === "confirmed";
  const card = el("div", "bk");
  const info = el("div");
  info.append(
    el("b", "", `${k.code} · ${longDate(k.date)} às ${k.start}`),
    el(
      "p",
      "",
      `${k.services.map((s) => s.name).join(" + ")} · ${k.durationMin} min · ${brl(k.totalCents)}`,
    ),
    el("p", "", `${termo()}: ${k.barber.name} · ${k.customer.name}`),
    el("p", "", ativo ? "Confirmado" : "Cancelado"),
  );

  if (ativo && !podeGerenciar) {
    info.append(el("p", "msg", "Informe também o WhatsApp para reagendar ou cancelar."));
  }

  const acoes = el("div", "acts");
  if (ativo && podeGerenciar) {
    const remarcar = el("button", "", "Reagendar");
    const cancelar = el("button", "del", "Cancelar");
    remarcar.onclick = () => {
      $("cResultado").replaceChildren();
      iniciarRemarcacao(k);
    };
    cancelar.onclick = async () => {
      $("cResultado").replaceChildren();
      await cancelarAgendamento(k);
    };
    acoes.append(remarcar, cancelar);
  }
  card.append(info, acoes);
  return card;
}

/* ---------- Sessão (sobrevive a recarregar a aba) ---------- */
function upsertSessao(registro) {
  bookings = bookings.filter(
    (b) => b.code !== registro.code && b.status === "confirmed",
  );
  if (registro.status === "confirmed") bookings.push(registro);
}

function gravarSessao() {
  try {
    sessionStorage.setItem(
      SESSION_KEY,
      JSON.stringify(
        bookings
          .filter((b) => b.status === "confirmed")
          .map((b) => ({ code: b.code, phone: b.customer.phone })),
      ),
    );
  } catch {
    /* modo privado, ignora */
  }
}

async function carregarSessao() {
  let itens = [];
  try {
    itens = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "[]");
  } catch {
    itens = [];
  }
  if (!Array.isArray(itens)) return;

  const encontrados = [];
  for (const item of itens.slice(0, 20)) {
    if (!item?.code || !item?.phone) continue;
    try {
      const registro = await api(
        "GET",
        `/bookings/${encodeURIComponent(item.code)}?phone=${digitos(item.phone)}`,
      );
      if (registro.status === "confirmed") encontrados.push(registro);
    } catch {
      /* agendamento sumiu/cancelado: ignora */
    }
  }
  bookings = encontrados;
  gravarSessao();
  renderAgendamentos();
}

/* ---------- Inicialização ---------- */
async function iniciar() {
  try {
    const [tenant, servicos, barbeiros] = await Promise.all([
      api("GET", ""),
      api("GET", "/services"),
      api("GET", "/barbers"),
    ]);

    state.tenant = tenant;
    state.services = servicos.services;
    state.barbers = barbeiros.barbers;
    termoProfissional = String(tenant.theme?.agentLabel || "Profissional").trim() || "Profissional";
    aplicarTermo();

    document.title = `${tenant.name} · Agendamento`;
    renderMarca(tenant.name, tenant.theme?.logo);
    const marca = $("marca");
    if (marca) marca.href = `/?barbearia=${encodeURIComponent(tenant.slug)}`;
    const subtitulo = document.querySelector(".top p");
    if (subtitulo) subtitulo.textContent = "Agendamento online";
    const linkAdmin = $("linkAdmin");
    if (linkAdmin) {
      linkAdmin.href = `/admin/?barbearia=${encodeURIComponent(tenant.slug)}`;
      linkAdmin.textContent = "Acesso ao painel";
    }
    aplicarTema(tenant.theme);

    refresh();
    renderHorarios();
    await carregarSessao();
  } catch (erro) {
    const msg = $("slotMsg");
    if (msg) {
      msg.textContent =
        "Não foi possível carregar a barbearia. Verifique o endereço e tente novamente.";
    }
    console.error("[tkbarber]", erro);
    $("confirmBtn").disabled = true;
  }
}

/* ---------- Eventos ---------- */
$("confirmBtn").onclick = confirmarAgendamento;
$("cancelEdit").onclick = () => {
  resetForm();
  renderHorarios();
};
$("okClose").onclick = () => $("okDlg").close();
function mascararTelefone(evento) {
  let v = evento.target.value.replace(/\D/g, "").slice(0, 11);
  v = v.replace(/^(\d{2})(\d)/, "($1) $2").replace(/(\d{4,5})(\d{4})$/, "$1-$2");
  evento.target.value = v;
}
$("fPhone").addEventListener("input", mascararTelefone);
$("cPhone").addEventListener("input", mascararTelefone);

iniciar();
