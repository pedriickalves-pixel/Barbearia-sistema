/* =========================================================
   Painel TK BARBER
   - login por sessão (cookie httpOnly)
   - serviços, barbeiros, expediente semanal, folgas e loja
   ========================================================= */

const API = "/api/admin";
const WD = ["Domingo", "Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado"];
const PAPEL = { owner: "Dono", manager: "Gerente", barber: "Barbeiro" };

const state = {
  me: null,
  servicos: [],
  barbeiros: [],
  barbeiroId: null,
  horas: new Map(),
  folgas: [],
  editandoServico: null,
  editandoBarbeiro: null,
  seqHoras: 0,
  seqFolgas: 0,
};

/* ---------- Utilidades ---------- */
const $ = (id) => document.getElementById(id);
const el = (tag, cls, texto) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (texto !== undefined) e.textContent = texto;
  return e;
};
const pad = (n) => String(n).padStart(2, "0");
const brl = (centavos) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(
    (centavos ?? 0) / 100,
  );
const horaParaMin = (texto) => {
  const m = /^(\d{2}):(\d{2})$/.exec(String(texto ?? ""));
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};
const minParaHora = (min) => `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
const dataCurta = (iso) => {
  const [a, m, d] = iso.split("-").map(Number);
  const dt = new Date(a, m - 1, d);
  return `${WD[dt.getDay()].slice(0, 3).toLowerCase()}, ${pad(d)}/${pad(m)}/${a}`;
};
const mensagemErro = (erro) => {
  if (erro?.details?.length) return erro.details[0].mensagem;
  return erro?.message || "Não foi possível concluir. Tente de novo.";
};
const hojeISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const digitos = (texto) => String(texto ?? "").replace(/\D/g, "");
const linkWhats = (telefone, texto) => {
  let numero = digitos(telefone);
  if (numero.length <= 11) numero = `55${numero}`;
  return `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`;
};
const somarDiasISO = (iso, dias) => {
  const [a, m, d] = iso.split("-").map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + dias);
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
};
function hojeNoFuso(tz) {
  const partes = new Intl.DateTimeFormat("en-US", {
    timeZone: tz || state.me?.tenant?.timezone || "America/Recife",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

async function api(metodo, caminho, corpo) {
  const res = await fetch(API + caminho, {
    method: metodo,
    credentials: "same-origin",
    headers: {
      ...(corpo ? { "content-type": "application/json" } : {}),
      ...(metodo !== "GET" ? { "x-tk-admin": "1" } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });

  let dados = null;
  try {
    dados = await res.json();
  } catch {
    dados = null;
  }

  if (!res.ok) {
    if (res.status === 401 && caminho !== "/login") mostrarLogin();
    const erro = new Error(dados?.message || "Não foi possível concluir.");
    erro.status = res.status;
    erro.details = dados?.details;
    throw erro;
  }
  return dados;
}

let toastTimer = null;
function toast(texto) {
  const caixa = $("toast");
  caixa.textContent = texto;
  caixa.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => caixa.classList.remove("show"), 2600);
}

/* ---------- Login / sessão ---------- */
function mostrarLogin() {
  $("app").hidden = true;
  $("login").hidden = false;
  $("senha").value = "";
  $("email").focus();
}

async function entrar(me) {
  state.me = me;
  $("login").hidden = true;
  $("app").hidden = false;
  $("tenantNome").textContent = me.tenant.name;
  $("usuario").textContent = `${me.user.name} · ${PAPEL[me.role] ?? me.role}`;
  $("verSite").href = `/?barbearia=${encodeURIComponent(me.tenant.slug)}`;

  const barbeiro = me.role === "barber";
  if (barbeiro) {
    $("tabs").querySelector('[data-tab="servicos"]').hidden = true;
    $("tabs").querySelector('[data-tab="barbeiros"]').hidden = true;
    $("tabs").querySelector('[data-tab="loja"]').hidden = true;
    state.barbeiroId = me.barber?.id ?? null;
  }

  await carregarBarbeiros();

  if (barbeiro) {
    trocarAba("agenda");
    if (!state.barbeiroId) {
      $("chipsBarbeiros").replaceChildren(
        el("p", "vazio", "Sua conta ainda não está vinculada a um barbeiro. Fale com o dono."),
      );
      $("horariosBox").hidden = true;
      $("folgasBox").hidden = true;
    }
  } else {
    await Promise.all([carregarServicos(), carregarLoja()]);
    trocarAba("agenda");
  }
}

$("loginForm").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const botao = $("loginBtn");
  botao.disabled = true;
  botao.textContent = "Entrando…";
  $("loginErro").textContent = "";
  try {
    const me = await api("POST", "/login", {
      email: $("email").value.trim(),
      password: $("senha").value,
    });
    await entrar(me);
  } catch (erro) {
    $("loginErro").textContent = mensagemErro(erro);
  } finally {
    botao.disabled = false;
    botao.textContent = "Entrar";
  }
});

$("sair").addEventListener("click", async () => {
  try {
    await api("POST", "/logout");
  } catch {
    /* sessão já caiu */
  }
  location.reload();
});

/* ---------- Abas ---------- */
function trocarAba(nome) {
  for (const aba of document.querySelectorAll(".tab")) {
    aba.setAttribute("aria-current", String(aba.dataset.tab === nome));
  }
  for (const view of document.querySelectorAll(".view")) {
    view.hidden = view.id !== `view-${nome}`;
  }
  if (nome === "agenda") {
    renderBarbeiroFiltro();
    carregarAgenda().catch(() => {});
  }
  if (nome === "horarios" && state.barbeiroId) {
    selecionarBarbeiro(state.barbeiroId);
  }
  if (nome === "loja" && state.me?.role !== "barber") {
    carregarLoja().catch(() => {});
  }
}
for (const aba of document.querySelectorAll(".tab")) {
  aba.addEventListener("click", () => trocarAba(aba.dataset.tab));
}

/* ---------- Agenda ---------- */
const AG_STATUS = {
  confirmed: "Confirmado",
  cancelled: "Cancelado",
  completed: "Concluído",
  no_show: "Faltou",
};

function periodoAgenda() {
  const hoje = hojeNoFuso();
  const valor = $("agPeriodo").value;
  if (valor === "hoje") return { de: hoje, ate: hoje };
  const dias = Number(valor) || 7;
  return { de: hoje, ate: somarDiasISO(hoje, dias - 1) };
}

function renderBarbeiroFiltro() {
  const selecao = $("agBarbeiro");
  const atual = selecao.value;
  selecao.replaceChildren();
  const todos = el("option", "", "Todos");
  todos.value = "";
  selecao.append(todos);
  for (const b of state.barbeiros) {
    const opcao = el("option", "", b.active ? b.name : `${b.name} (inativo)`);
    opcao.value = String(b.id);
    selecao.append(opcao);
  }
  if ([...selecao.options].some((o) => o.value === atual)) selecao.value = atual;
  $("agBarbeiroBox").hidden = state.me?.role === "barber";
}

async function carregarAgenda() {
  if (!state.me) return;
  const { de, ate } = periodoAgenda();
  const status = $("agStatus").value;
  const barbeiro = state.me.role === "barber" ? "" : $("agBarbeiro").value;

  const params = new URLSearchParams({ from: de, to: ate, status });
  if (barbeiro) params.set("barberId", barbeiro);

  $("agResumo").textContent = "Carregando…";
  try {
    const { bookings } = await api("GET", `/bookings?${params}`);
    renderAgenda(bookings);
  } catch (erro) {
    $("listaAgenda").replaceChildren();
    $("agVazio").hidden = true;
    $("agResumo").textContent = mensagemErro(erro);
  }
}

function renderAgenda(bookings) {
  const caixa = $("listaAgenda");
  caixa.replaceChildren();
  $("agVazio").hidden = bookings.length > 0;

  const ativos = bookings.filter((b) => b.status === "confirmed").length;
  if (!bookings.length) {
    $("agResumo").textContent = "Nenhum agendamento nesse período.";
    return;
  }
  $("agResumo").textContent =
    `${bookings.length} agendamento${bookings.length === 1 ? "" : "s"}` +
    (ativos !== bookings.length ? ` · ${ativos} ativo${ativos === 1 ? "" : "s"}` : "");

  let diaAtual = null;
  for (const b of bookings) {
    if (b.date !== diaAtual) {
      diaAtual = b.date;
      caixa.append(el("h3", "agDia", dataCurta(b.date)));
    }
    caixa.append(cardAgenda(b));
  }
}

function cardAgenda(b) {
  const item = el("div", "agItem");

  const hora = el("div", "agHora");
  hora.append(el("b", "", b.start), el("small", "", b.end));

  const info = el("div", "agInfo");
  info.append(
    el("b", "", b.customer.name),
    el("small", "", `${b.services.map((s) => s.name).join(" + ")} · ${brl(b.totalCents)}`),
    el("small", "", `${b.barber.name} · ${b.code}`),
  );

  const acoes = el("div", "agAcoes");
  acoes.append(
    el("span", `status ${b.status === "confirmed" ? "on" : "off"}`, AG_STATUS[b.status] ?? b.status),
  );

  const zap = el("a", "btn ghost small", "WhatsApp");
  zap.href = linkWhats(
    b.customer.phone,
    `Olá, ${b.customer.name.split(" ")[0]}! Sobre seu agendamento ${b.code} em ${dataCurta(b.date)} às ${b.start}.`,
  );
  zap.target = "_blank";
  zap.rel = "noopener";
  acoes.append(zap);

  if (b.status === "confirmed") {
    const cancelar = el("button", "btn del small", "Cancelar");
    cancelar.type = "button";
    cancelar.onclick = () => cancelarAgenda(b);
    acoes.append(cancelar);
  }

  item.append(hora, info, acoes);
  return item;
}

async function cancelarAgenda(b) {
  const ok = window.confirm(
    `Cancelar o agendamento ${b.code} de ${b.customer.name} em ${dataCurta(b.date)} às ${b.start}?`,
  );
  if (!ok) return;
  try {
    await api("POST", `/bookings/${b.id}/cancel`);
    toast("Agendamento cancelado.");
    await carregarAgenda();
  } catch (erro) {
    toast(mensagemErro(erro));
  }
}

$("agAtualizar").addEventListener("click", () => carregarAgenda());
$("agPeriodo").addEventListener("change", () => carregarAgenda());
$("agStatus").addEventListener("change", () => carregarAgenda());
$("agBarbeiro").addEventListener("change", () => carregarAgenda());

/* ---------- Serviços ---------- */
async function carregarServicos() {
  const { services } = await api("GET", "/services");
  state.servicos = services;
  renderServicos();
}

function renderServicos() {
  const lista = $("listaServicos");
  lista.replaceChildren();
  $("svcVazio").hidden = state.servicos.length > 0;

  for (const s of state.servicos) {
    const item = el("div", "item");
    const info = el("div", "info");
    info.append(
      el("b", "", s.name),
      el("small", "", `${s.durationMin} min · ${brl(s.priceCents)}`),
    );

    const mini = el("div", "mini");
    mini.append(el("span", `status ${s.active ? "on" : "off"}`, s.active ? "Ativo" : "Inativo"));

    const editar = el("button", "btn ghost small", "Editar");
    editar.type = "button";
    editar.onclick = () => abrirServico(s);

    const alternar = el("button", "btn ghost small", s.active ? "Desativar" : "Ativar");
    alternar.type = "button";
    alternar.onclick = async () => {
      alternar.disabled = true;
      try {
        await api("PATCH", `/services/${s.id}`, { active: !s.active });
        await carregarServicos();
        toast(s.active ? "Serviço desativado." : "Serviço reativado.");
      } catch (erro) {
        toast(mensagemErro(erro));
      } finally {
        alternar.disabled = false;
      }
    };

    mini.append(editar, alternar);
    item.append(info, mini);
    lista.append(item);
  }
}

function abrirServico(servico) {
  state.editandoServico = servico;
  $("svcTitulo").textContent = servico ? "Editar serviço" : "Novo serviço";
  $("svcNome").value = servico?.name ?? "";
  $("svcDur").value = servico?.durationMin ?? 30;
  $("svcPreco").value = servico ? (servico.priceCents / 100).toFixed(2) : "";
  $("svcAtivo").checked = servico ? Boolean(servico.active) : true;
  $("svcErro").textContent = "";
  $("dlgServico").showModal();
  $("svcNome").focus();
}

$("novoServico").addEventListener("click", () => abrirServico(null));

$("formServico").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const nome = $("svcNome").value.trim();
  const duracao = Number($("svcDur").value);
  const preco = Math.round(Number($("svcPreco").value) * 100);

  if (nome.length < 2) return ($("svcErro").textContent = "Informe o nome do serviço.");
  if (!Number.isInteger(duracao) || duracao < 5 || duracao > 480) {
    return ($("svcErro").textContent = "Duração deve ficar entre 5 e 480 minutos.");
  }
  if (!Number.isInteger(preco) || preco < 0) {
    return ($("svcErro").textContent = "Informe um preço válido.");
  }

  const dados = {
    name: nome,
    durationMin: duracao,
    priceCents: preco,
    active: $("svcAtivo").checked,
  };

  const botao = $("svcSalvar");
  botao.disabled = true;
  $("svcErro").textContent = "";
  try {
    if (state.editandoServico) {
      await api("PATCH", `/services/${state.editandoServico.id}`, dados);
    } else {
      await api("POST", "/services", dados);
    }
    $("dlgServico").close();
    await carregarServicos();
    toast("Serviço salvo.");
  } catch (erro) {
    $("svcErro").textContent = mensagemErro(erro);
  } finally {
    botao.disabled = false;
  }
});

/* ---------- Barbeiros ---------- */
async function carregarBarbeiros() {
  const { barbers } = await api("GET", "/barbers");
  state.barbeiros = barbers;

  renderBarbeiros();
  renderChips();
  renderBarbeiroFiltro();

  if (!state.barbeiroId && state.barbeiros.length) {
    state.barbeiroId =
      state.me?.role === "barber"
        ? state.me.barber?.id ?? state.barbeiros[0].id
        : state.barbeiros[0].id;
    renderChips();
  }
}

function renderBarbeiros() {
  const lista = $("listaBarbeiros");
  lista.replaceChildren();
  $("barVazio").hidden = state.barbeiros.length > 0;

  for (const b of state.barbeiros) {
    const item = el("div", "item");
    const info = el("div", "info");
    info.append(el("b", "", b.name), el("small", "", b.bio || "Sem especialidade informada"));

    const mini = el("div", "mini");
    mini.append(el("span", `status ${b.active ? "on" : "off"}`, b.active ? "Ativo" : "Inativo"));

    const horarios = el("button", "btn ghost small", "Horários");
    horarios.type = "button";
    horarios.onclick = () => {
      state.barbeiroId = b.id;
      trocarAba("horarios");
    };

    const editar = el("button", "btn ghost small", "Editar");
    editar.type = "button";
    editar.onclick = () => abrirBarbeiro(b);

    const alternar = el("button", "btn ghost small", b.active ? "Desativar" : "Ativar");
    alternar.type = "button";
    alternar.onclick = async () => {
      alternar.disabled = true;
      try {
        await api("PATCH", `/barbers/${b.id}`, { active: !b.active });
        await carregarBarbeiros();
        toast(b.active ? "Barbeiro desativado." : "Barbeiro reativado.");
      } catch (erro) {
        toast(mensagemErro(erro));
      } finally {
        alternar.disabled = false;
      }
    };

    mini.append(horarios, editar, alternar);
    item.append(info, mini);
    lista.append(item);
  }
}

function abrirBarbeiro(barbeiro) {
  state.editandoBarbeiro = barbeiro;
  $("barTitulo").textContent = barbeiro ? "Editar barbeiro" : "Novo barbeiro";
  $("barNome").value = barbeiro?.name ?? "";
  $("barBio").value = barbeiro?.bio ?? "";
  $("barAtivo").checked = barbeiro ? Boolean(barbeiro.active) : true;
  $("barErro").textContent = "";
  $("dlgBarbeiro").showModal();
  $("barNome").focus();
}

$("novoBarbeiro").addEventListener("click", () => abrirBarbeiro(null));

$("formBarbeiro").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const nome = $("barNome").value.trim();
  if (nome.length < 2) return ($("barErro").textContent = "Informe o nome do barbeiro.");

  const dados = {
    name: nome,
    bio: $("barBio").value.trim() || null,
    active: $("barAtivo").checked,
  };

  const botao = $("barSalvar");
  botao.disabled = true;
  $("barErro").textContent = "";
  try {
    if (state.editandoBarbeiro) {
      await api("PATCH", `/barbers/${state.editandoBarbeiro.id}`, dados);
    } else {
      await api("POST", "/barbers", dados);
    }
    $("dlgBarbeiro").close();
    await carregarBarbeiros();
    toast("Barbeiro salvo.");
  } catch (erro) {
    $("barErro").textContent = mensagemErro(erro);
  } finally {
    botao.disabled = false;
  }
});

/* ---------- Horários ---------- */
function renderChips() {
  const caixa = $("chipsBarbeiros");
  caixa.replaceChildren();

  const visiveis =
    state.me?.role === "barber"
      ? state.barbeiros.filter((b) => b.id === state.barbeiroId)
      : state.barbeiros;

  if (!visiveis.length) {
    caixa.append(
      el(
        "p",
        "vazio",
        state.me?.role === "barber"
          ? "Sua conta ainda não está vinculada a um barbeiro."
          : "Cadastre um barbeiro para definir horários.",
      ),
    );
    $("horariosBox").hidden = true;
    $("folgasBox").hidden = true;
    return;
  }

  for (const b of visiveis) {
    const chip = el("button", "chip");
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(b.id === state.barbeiroId));
    chip.append(document.createTextNode(b.name));
    if (!b.active) chip.append(el("small", "", " · inativo"));
    chip.onclick = () => selecionarBarbeiro(b.id);
    caixa.append(chip);
  }
}

async function selecionarBarbeiro(id) {
  state.barbeiroId = id;
  renderChips();
  $("horariosBox").hidden = false;
  $("folgasBox").hidden = false;
  await Promise.all([carregarHoras(id), carregarFolgas(id)]);
}

async function carregarHoras(barbeiroId) {
  const token = ++state.seqHoras;
  const { hours } = await api("GET", `/barbers/${barbeiroId}/hours`);
  if (token !== state.seqHoras) return;
  state.horas = new Map(hours.map((h) => [h.weekday, h]));
  renderSemana();
}

function renderSemana() {
  const caixa = $("semana");
  caixa.replaceChildren();

  for (let dia = 0; dia <= 6; dia++) {
    const faixa = state.horas.get(dia);
    const linha = el("div", "dia");

    linha.append(el("span", "nome", WD[dia]));

    const rotulo = el("label", "check");
    const atende = el("input");
    atende.type = "checkbox";
    atende.checked = Boolean(faixa);
    rotulo.append(atende, document.createTextNode(" Atende"));
    linha.append(rotulo);

    const abre = el("input");
    abre.type = "time";
    abre.value = faixa ? minParaHora(faixa.openMin) : "09:00";
    abre.disabled = !faixa;
    abre.setAttribute("aria-label", `Abertura de ${WD[dia]}`);

    const fecha = el("input");
    fecha.type = "time";
    fecha.value = faixa ? minParaHora(faixa.closeMin) : "19:00";
    fecha.disabled = !faixa;
    fecha.setAttribute("aria-label", `Fechamento de ${WD[dia]}`);

    atende.addEventListener("change", () => {
      abre.disabled = !atende.checked;
      fecha.disabled = !atende.checked;
    });

    linha.append(abre, fecha);
    caixa.append(linha);
  }
}

$("salvarHorarios").addEventListener("click", async () => {
  const barbeiroId = state.barbeiroId;
  if (!barbeiroId) return;

  const horas = [];
  $("hrMsg").textContent = "";
  const linhas = [...$("semana").children];
  for (const [dia, linha] of linhas.entries()) {
    const [atende, abre, fecha] = linha.querySelectorAll("input");
    if (!atende.checked) continue;

    const openMin = horaParaMin(abre.value);
    const closeMin = horaParaMin(fecha.value);
    if (openMin === null || closeMin === null) {
      return ($("hrMsg").textContent = "Preencha abertura e fechamento em todos os dias ativos.");
    }
    if (openMin >= closeMin) {
      return ($("hrMsg").textContent = "O fechamento precisa ser depois da abertura.");
    }
    horas.push({ weekday: dia, openMin, closeMin });
  }

  const botao = $("salvarHorarios");
  botao.disabled = true;
  try {
    await api("PUT", `/barbers/${barbeiroId}/hours`, { hours: horas });
    await carregarHoras(barbeiroId);
    toast("Expediente salvo.");
  } catch (erro) {
    $("hrMsg").textContent = mensagemErro(erro);
  } finally {
    botao.disabled = false;
  }
});

/* ---------- Folgas ---------- */
async function carregarFolgas(barbeiroId) {
  const token = ++state.seqFolgas;
  const { daysOff } = await api("GET", `/barbers/${barbeiroId}/days-off`);
  if (token !== state.seqFolgas) return;
  state.folgas = daysOff;
  renderFolgas();
}

function renderFolgas() {
  const caixa = $("listaFolgas");
  caixa.replaceChildren();
  $("folgaVazio").hidden = state.folgas.length > 0;

  for (const folga of state.folgas) {
    const item = el("div", "item");
    const info = el("div", "info");
    info.append(
      el("b", "", dataCurta(folga.date)),
      el("small", "", folga.reason || "Folga"),
    );

    const remover = el("button", "btn del", "Remover");
    remover.type = "button";
    remover.onclick = async () => {
      remover.disabled = true;
      try {
        await api("DELETE", `/barbers/${state.barbeiroId}/days-off/${folga.id}`);
        await carregarFolgas(state.barbeiroId);
        toast("Folga removida.");
      } catch (erro) {
        toast(mensagemErro(erro));
        remover.disabled = false;
      }
    };

    item.append(info, remover);
    caixa.append(item);
  }
}

$("formFolga").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  if (!state.barbeiroId) return;

  const data = $("folgaData").value;
  if (!data) return ($("folgaErro").textContent = "Escolha a data da folga.");

  $("folgaErro").textContent = "";
  try {
    await api("POST", `/barbers/${state.barbeiroId}/days-off`, {
      date: data,
      reason: $("folgaMotivo").value.trim() || null,
    });
    $("folgaData").value = "";
    $("folgaMotivo").value = "";
    await carregarFolgas(state.barbeiroId);
    toast("Folga adicionada.");
  } catch (erro) {
    $("folgaErro").textContent = mensagemErro(erro);
  }
});

/* ---------- Loja ---------- */
const FUSOS = [
  "America/Recife",
  "America/Fortaleza",
  "America/Bahia",
  "America/Sao_Paulo",
  "America/Manaus",
  "America/Rio_Branco",
];

async function carregarLoja() {
  const { tenant } = await api("GET", "/settings");
  const select = $("lojaFuso");
  if (!select.options.length) {
    for (const fuso of FUSOS) {
      const opcao = el("option", "", fuso);
      opcao.value = fuso;
      select.append(opcao);
    }
  }
  $("lojaNome").value = tenant.name;
  $("lojaSlug").value = tenant.slug;
  $("lojaSlugPreview").textContent = tenant.slug;
  $("lojaFone").value = tenant.phone || "";
  $("lojaEndereco").value = tenant.address || "";
  select.value = FUSOS.includes(tenant.timezone) ? tenant.timezone : FUSOS[0];
  $("lojaCor").value = tenant.theme?.accent || "#c8923a";
}

$("lojaSlug").addEventListener("input", () => {
  $("lojaSlugPreview").textContent = $("lojaSlug").value || "slug";
});

$("formLoja").addEventListener("submit", async (evento) => {
  evento.preventDefault();
  const botao = $("salvarLoja");
  botao.disabled = true;
  $("lojaMsg").textContent = "";
  try {
    const { tenant } = await api("PATCH", "/settings", {
      name: $("lojaNome").value.trim(),
      slug: $("lojaSlug").value.trim().toLowerCase(),
      timezone: $("lojaFuso").value,
      phone: $("lojaFone").value.trim() || null,
      address: $("lojaEndereco").value.trim() || null,
      theme: { accent: $("lojaCor").value },
    });

    $("tenantNome").textContent = tenant.name;
    $("verSite").href = `/?barbearia=${encodeURIComponent(tenant.slug)}`;
    state.me.tenant.slug = tenant.slug;
    state.me.tenant.name = tenant.name;
    $("lojaMsg").textContent = "Salvo.";
    toast("Loja atualizada.");
  } catch (erro) {
    $("lojaMsg").textContent = mensagemErro(erro);
  } finally {
    botao.disabled = false;
  }
});

/* ---------- Diálogos: fechar ---------- */
for (const botao of document.querySelectorAll("[data-fechar]")) {
  botao.addEventListener("click", () => botao.closest("dialog")?.close());
}

/* ---------- Início ---------- */
(async function iniciar() {
  $("folgaData").min = hojeISO();
  try {
    const me = await api("GET", "/me");
    await entrar(me);
  } catch (erro) {
    mostrarLogin();
    if (erro.status && erro.status !== 401) {
      $("loginErro").textContent = mensagemErro(erro);
    }
  }
})();
