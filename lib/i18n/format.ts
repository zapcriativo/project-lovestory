// Formatação por idioma para a interface da leitora (substitui os "pt-BR" fixos de `lib/format.ts` nas telas dela).
// Preço continua em BRL; as datas de janela (grátis do mês) seguem o fuso de Brasília, que é onde a janela é definida.
import { SAO_PAULO_TZ } from "@/lib/constants";

function safe<T>(make: () => T, fallback: () => T): T {
  try {
    return make();
  } catch {
    return fallback();
  }
}

export function formatNumber(value: number, locale: string): string {
  return safe(
    () => new Intl.NumberFormat(locale).format(value),
    () => String(value),
  );
}

/** "31 de dezembro de 2026" / "December 31, 2026" (data da janela, no fuso de Brasília). */
export function formatDateLong(iso: string, locale: string): string {
  return safe(
    () => new Intl.DateTimeFormat(locale, { timeZone: SAO_PAULO_TZ, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)),
    () => iso.slice(0, 10),
  );
}

/** "R$ 29,90" no formato do idioma; a moeda é sempre BRL. */
export function formatPrice(cents: number, locale: string): string {
  return safe(
    () => new Intl.NumberFormat(locale, { style: "currency", currency: "BRL", currencyDisplay: "narrowSymbol" }).format(cents / 100),
    () => `R$ ${(cents / 100).toFixed(2)}`,
  );
}

/** "A, B e C" / "A, B, and C", conforme o idioma. */
export function formatList(items: readonly string[], locale: string): string {
  return safe(
    () => new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(items),
    () => items.join(", "),
  );
}

/** Como `formatList`, mas em pedaços: cada item vem com o seu índice (para virar link) e os conectores como texto. */
export function formatListParts(items: readonly string[], locale: string): { type: "element" | "literal"; value: string; index: number }[] {
  const parts = safe(
    () => new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).formatToParts(items),
    () => items.flatMap((value, i) => (i === 0 ? [{ type: "element" as const, value }] : [{ type: "literal" as const, value: ", " }, { type: "element" as const, value }])),
  );
  let index = -1;
  return parts.map((p) => ({ type: p.type, value: p.value, index: p.type === "element" ? ++index : -1 }));
}

/** Nome do país no idioma (a partir do código ISO-2). Código desconhecido volta como veio. */
export function formatCountry(code: string, locale: string): string {
  return safe(
    () => new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code,
    () => code,
  );
}

/** Nome de um idioma no próprio idioma ou em outro (ex.: "es" em pt-BR → "espanhol"). */
export function formatLanguageName(code: string, locale: string): string {
  return safe(
    () => new Intl.DisplayNames([locale], { type: "language" }).of(code) ?? code,
    () => code,
  );
}

/** Caixa alta respeitando o idioma (ex.: "i" turco). */
export function upper(text: string, locale: string): string {
  return safe(
    () => text.toLocaleUpperCase(locale),
    () => text.toUpperCase(),
  );
}
