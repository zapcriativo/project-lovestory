// Brasília não tem horário de verão desde 2019: UTC−3 fixo.
const BRT_OFFSET_HOURS = -3;
const RELEASE_WEEKDAY = 1; // segunda
const RELEASE_HOUR = 19;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/** Primeira segunda-feira 19h (Brasília) estritamente depois de `after`. */
export function nextRelease(after: Date): Date {
  // Trabalha no "relógio de Brasília" deslocando o instante.
  const local = new Date(after.getTime() + BRT_OFFSET_HOURS * 3600_000);
  const candidate = new Date(
    Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), RELEASE_HOUR),
  );
  const daysAhead = (RELEASE_WEEKDAY - candidate.getUTCDay() + 7) % 7;
  candidate.setUTCDate(candidate.getUTCDate() + daysAhead);
  let result = new Date(candidate.getTime() - BRT_OFFSET_HOURS * 3600_000);
  if (result.getTime() <= after.getTime()) result = new Date(result.getTime() + WEEK_MS);
  return result;
}

/**
 * Datas de publicação de uma temporada: capítulo 1 na estreia, os seguintes
 * nas segundas às 19h de Brasília.
 */
export function seasonSchedule(premiere: Date, chapters: number): Date[] {
  if (chapters < 1) return [];
  const dates = [premiere];
  let next = nextRelease(premiere);
  for (let i = 1; i < chapters; i++) {
    dates.push(next);
    next = new Date(next.getTime() + WEEK_MS);
  }
  return dates;
}
