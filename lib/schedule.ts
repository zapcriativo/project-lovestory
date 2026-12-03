// Datas do catálogo. Não há mais calendário semanal: o admin agenda cada história (publish_at livre).
// Brasília não tem horário de verão desde 2019: UTC−3 fixo (mesma regra de lib/datetime.ts).
const BRT_OFFSET_MS = -3 * 3600_000;

/**
 * Janela padrão da "grátis do mês": do dia 1º 00:00 do mês (horário de Brasília) em que `date` cai
 * até o dia 1º 00:00 do mês seguinte (fim exclusivo). Devolve ISO/UTC.
 */
export function monthWindow(date: Date = new Date()): { startsAt: string; endsAt: string } {
  const local = new Date(date.getTime() + BRT_OFFSET_MS);
  const start = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), 1) - BRT_OFFSET_MS;
  const end = Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - BRT_OFFSET_MS;
  return { startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() };
}

/**
 * Janela da "grátis do mês" pedida pelo admin, sem começar no passado: início = max(início pedido, agora).
 * - Mês corrente ("Este mês" ou "AAAA-MM" do mês atual): de agora até o dia 1º do mês seguinte. Assim uma
 *   grátis encerrada antes no mesmo mês ("Encerrar agora" a fecha em `agora`) não conflita com a nova.
 * - Mês futuro: dia 1º 00:00 até o dia 1º do mês seguinte (Brasília).
 * - Período personalizado: início no passado vira `agora`; o fim fica como veio.
 * Janelas que já terminaram nunca conflitam (terminam antes de `agora`); só vigentes/futuras podem cruzar.
 */
export function clampFreeWindow(window: { startsAt: string; endsAt: string }, now: Date = new Date()): { startsAt: string; endsAt: string } {
  const start = Math.max(new Date(window.startsAt).getTime(), now.getTime());
  return { startsAt: new Date(start).toISOString(), endsAt: window.endsAt };
}

/** Janela de um mês informado como "AAAA-MM" (ex.: "2027-01"), em horário de Brasília. null se inválido. */
export function monthWindowFor(month: string): { startsAt: string; endsAt: string } | null {
  const m = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month);
  if (!m) return null;
  // Meio-dia do dia 1º em Brasília cai com certeza dentro do mês.
  return monthWindow(new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, 1, 15)));
}

/** "31/12" em horário de Brasília. */
function brtDayMonth(ms: number): string {
  const local = new Date(ms + BRT_OFFSET_MS);
  return `${String(local.getUTCDate()).padStart(2, "0")}/${String(local.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * Mensagem para quando a nova grátis do mês cruza outra janela (vigente ou agendada): diz qual é e como resolver.
 * `clash` null = o banco recusou mas a janela não foi encontrada (corrida); mensagem genérica.
 */
export function freeMonthClashMessage(
  clash: { title: string | null; startsAt: string; endsAt: string } | null,
  now: Date = new Date(),
): string {
  if (!clash) return "Já existe uma grátis do mês nesse período. Confira as outras grátis do mês e desmarque a que cruza este período.";
  const title = clash.title ? `“${clash.title}”` : "Outra história";
  // Fim exclusivo: mostra o último instante dentro da janela.
  const lastDay = brtDayMonth(new Date(clash.endsAt).getTime() - 1);
  if (new Date(clash.startsAt) <= now) {
    return `${title} é a grátis do mês vigente (até ${lastDay}). Encerre-a antes na página dela (“Encerrar agora”) ou escolha um período que comece depois de ${lastDay}.`;
  }
  const firstDay = brtDayMonth(new Date(clash.startsAt).getTime());
  return `${title} já está agendada como grátis do mês de ${firstDay} a ${lastDay}, e os períodos se cruzam. Remova essa janela na página dela ou escolha um período que não se cruze com ela.`;
}
