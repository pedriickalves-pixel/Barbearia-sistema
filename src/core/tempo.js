/** Utilidades de data/hora. Tudo é tratado em "minutos desde 00:00" + data ISO. */

import { config } from "../config.js";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function dataValida(texto) {
  if (typeof texto !== "string" || !ISO.test(texto)) return false;
  const [a, m, d] = texto.split("-").map(Number);
  const data = new Date(Date.UTC(a, m - 1, d));
  return (
    data.getUTCFullYear() === a &&
    data.getUTCMonth() === m - 1 &&
    data.getUTCDate() === d
  );
}

/** Dia da semana (0 = domingo) de uma data ISO, sem depender do fuso local. */
export function diaDaSemana(dataIso) {
  const [a, m, d] = dataIso.split("-").map(Number);
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay();
}

function partesNoFuso(timezone, instante) {
  const opcoes = {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  };
  // Um fuso inválido não pode derrubar a agenda: cai para o padrão e, por
  // último, UTC. (O cadastro da loja já valida o fuso ao salvar.)
  for (const fuso of [timezone, config.timezonePadrao, "UTC"]) {
    try {
      return new Intl.DateTimeFormat("en-US", { ...opcoes, timeZone: fuso }).formatToParts(
        instante,
      );
    } catch {
      /* tenta o próximo */
    }
  }
  throw new RangeError(`Nenhum fuso horário válido (${timezone}).`);
}

/** Data e minuto atuais no fuso da barbearia. */
export function agoraNoFuso(timezone, instante = new Date()) {
  const partes = partesNoFuso(timezone, instante);
  const p = Object.fromEntries(partes.map((x) => [x.type, x.value]));
  return {
    data: `${p.year}-${p.month}-${p.day}`,
    minutos: (Number(p.hour) % 24) * 60 + Number(p.minute),
  };
}

export function somarDias(dataIso, dias) {
  const [a, m, d] = dataIso.split("-").map(Number);
  const data = new Date(Date.UTC(a, m - 1, d));
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
}

/** 540 -> "09:00" */
export function hhmm(minutos) {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/** "09:30" -> 570 */
export function paraMinutos(texto) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(texto ?? ""));
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}
