// Conversão entre <input type="datetime-local"> (horário de Brasília) e ISO/UTC.
// Brasília está em UTC−3 fixo desde o fim do horário de verão (2019).
const OFFSET = "-03:00";

export function brtInputToIso(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = value.length === 16 ? `${value}:00` : value;
  const date = new Date(`${normalized}${OFFSET}`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function isoToBrtInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const shifted = new Date(new Date(iso).getTime() - 3 * 3600_000);
  return shifted.toISOString().slice(0, 16);
}
