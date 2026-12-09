// Resolução do idioma da pessoa. Funções puras: quem lê cookie/cabeçalho é `lib/i18n/server.ts`.
import { BUILTIN_LOCALES, DEFAULT_LOCALE, isLocaleCode, normalizeLocale, type Locale } from "@/lib/i18n/config";

/** "pt-BR,pt;q=0.9,en;q=0.8" → ["pt-BR", "pt", "en"], do mais para o menos preferido. */
export function parseAcceptLanguage(header: string | null | undefined): string[] {
  if (!header) return [];
  return header
    .split(",")
    .map((part, index) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.map((p) => p.trim()).find((p) => p.startsWith("q="));
      const quality = q ? Number(q.slice(2)) : 1;
      return { tag: tag.trim(), quality: Number.isFinite(quality) ? quality : 0, index };
    })
    .filter((x) => x.tag && x.tag !== "*" && x.quality > 0 && isLocaleCode(x.tag))
    .sort((a, b) => b.quality - a.quality || a.index - b.index)
    .map((x) => x.tag);
}

/**
 * Procura `wanted` entre os idiomas disponíveis: igual (sem diferenciar caixa) ou, para códigos regionais como
 * "pt-PT" ou "en-US", a mesma língua base ("pt" → o primeiro disponível que comece com "pt").
 */
export function matchLocale(wanted: string, available: readonly Locale[]): Locale | null {
  if (!isLocaleCode(wanted)) return null;
  const code = normalizeLocale(wanted);
  const exact = available.find((a) => normalizeLocale(a) === code);
  if (exact) return exact;
  const base = code.split("-")[0];
  return available.find((a) => normalizeLocale(a).split("-")[0] === base) ?? null;
}

export type ResolveInput = {
  /** Valor do cookie `entrelinhas_lang` (escolha explícita da pessoa). */
  cookie?: string | null;
  /** `profiles.locale` da conta logada (vale quando não há cookie, ex.: aparelho novo). */
  profile?: string | null;
  /** Cabeçalho `Accept-Language` do navegador. */
  acceptLanguage?: string | null;
  /** Idiomas aceitos. Padrão: os 4 embutidos; o back-end passa os idiomas ativos da tabela `languages`. */
  available?: readonly Locale[];
  fallback?: Locale;
};

/** Cookie → perfil → Accept-Language → padrão. Só devolve idiomas disponíveis. */
export function resolveLocale({ cookie, profile, acceptLanguage, available = BUILTIN_LOCALES, fallback = DEFAULT_LOCALE }: ResolveInput): Locale {
  if (cookie) {
    const hit = matchLocale(cookie, available);
    if (hit) return hit;
  }
  if (profile) {
    const hit = matchLocale(profile, available);
    if (hit) return hit;
  }
  for (const tag of parseAcceptLanguage(acceptLanguage)) {
    const hit = matchLocale(tag, available);
    if (hit) return hit;
  }
  return fallback;
}
