import { config } from "../config.js";
import { agoraNoFuso, diaDaSemana } from "./tempo.js";

export const PASSO_MIN = 30;

/**
 * Calcula os horários possíveis para uma combinação de serviços.
 * Mesma regra do protótipo, porém executada no servidor:
 *  1) o barbeiro trabalha no dia e o atendimento cabe no expediente;
 *  2) se for hoje, o horário ainda não passou;
 *  3) não sobrepõe outro agendamento confirmado dele.
 */
export function calcularDisponibilidade({
  tenant,
  servicos,
  barbeiros,
  expedientes,
  folgas,
  agendamentos,
  data,
  barbeiro = "any",
  ignorarAgendamentoId = null,
}) {
  const duracaoMin = servicos.reduce((total, s) => total + s.durationMin, 0);
  const totalCents = servicos.reduce((total, s) => total + s.priceCents, 0);
  if (!duracaoMin) return { duracaoMin: 0, totalCents: 0, slots: [] };

  const diaSemana = diaDaSemana(data);
  const hoje = agoraNoFuso(tenant.timezone);

  const elegiveis = barbeiros.filter((b) => {
    if (barbeiro !== "any" && b.id !== barbeiro) return false;
    if (folgas.has(b.id)) return false;
    return Boolean(expedientes.get(b.id)?.[diaSemana]);
  });

  if (!elegiveis.length) return { duracaoMin, totalCents, slots: [] };

  const abertura = Math.min(
    ...elegiveis.map((b) => expedientes.get(b.id)[diaSemana].openMin),
  );
  const fechamento = Math.max(
    ...elegiveis.map((b) => expedientes.get(b.id)[diaSemana].closeMin),
  );

  const ocupados =
    ignorarAgendamentoId == null
      ? agendamentos
      : agendamentos.filter((k) => k.id !== ignorarAgendamentoId);

  const slots = [];
  for (
    let inicio = abertura;
    inicio + duracaoMin <= fechamento;
    inicio += PASSO_MIN
  ) {
    if (
      data === hoje.data &&
      inicio <= hoje.minutos + config.antecedenciaMinimaMin
    ) {
      continue;
    }

    const livros = elegiveis.filter((b) => {
      const exp = expedientes.get(b.id)[diaSemana];
      if (inicio < exp.openMin || inicio + duracaoMin > exp.closeMin) return false;
      return !ocupados.some(
        (k) =>
          k.barberId === b.id &&
          inicio < k.endMin &&
          k.startMin < inicio + duracaoMin,
      );
    });

    if (livros.length) {
      slots.push({ startMin: inicio, barberIds: livros.map((b) => b.id) });
    }
  }

  return { duracaoMin, totalCents, slots };
}
