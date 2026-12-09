// Configuração de idiomas da interface (sem dependência de servidor, serve para client e testes).
//
// Os 4 idiomas abaixo têm dicionário de interface (`messages/*.ts`). O admin pode cadastrar outros idiomas de
// conteúdo (tabela `languages`); para eles a interface usa o dicionário em inglês (`dictionaryLocale`).
// A lista de idiomas válidos (os ativos em `languages`) vem do banco em `lib/i18n/server.ts`; aqui só há o que não depende dele.
import { DEFAULT_LANGUAGE, LANG_COOKIE } from "@/lib/constants";

export { LANG_COOKIE };
export const DEFAULT_LOCALE: string = DEFAULT_LANGUAGE;
/** Idioma usado na interface quando o idioma escolhido não tem dicionário. */
export const FALLBACK_DICTIONARY_LOCALE = "en";

export const BUILTIN_LOCALES = ["pt-BR", "en", "es", "fr"] as const;
export type BuiltinLocale = (typeof BUILTIN_LOCALES)[number];

/** Código de idioma (BCP-47). Pode ser um idioma cadastrado no admin sem dicionário de interface. */
export type Locale = string;

/** Um ano: a cookie vale pelo tempo em que a pessoa não muda de ideia. */
export const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isBuiltinLocale(value: unknown): value is BuiltinLocale {
  return typeof value === "string" && (BUILTIN_LOCALES as readonly string[]).includes(value);
}

/** Forma aceitável de um código de idioma (ex.: "pt-BR", "en", "zh-Hant"). Não prova que o idioma existe. */
export function isLocaleCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(value);
}

/** Normaliza a caixa: "pt-br" → "pt-BR", "EN" → "en", "zh-hant" → "zh-Hant". */
export function normalizeLocale(value: string): string {
  const [lang, ...rest] = value.trim().split("-");
  return [
    lang.toLowerCase(),
    ...rest.map((part) => (part.length === 2 ? part.toUpperCase() : part.length === 4 ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part)),
  ].join("-");
}

/** Qual dicionário de interface vale para o idioma: o próprio, o da mesma língua base, ou o inglês. */
export function dictionaryLocale(locale: Locale): BuiltinLocale {
  const normalized = isLocaleCode(locale) ? normalizeLocale(locale) : "pt-BR";
  if (isBuiltinLocale(normalized)) return normalized;
  const base = normalized.split("-")[0];
  if (base === "pt") return "pt-BR";
  if (isBuiltinLocale(base)) return base;
  return FALLBACK_DICTIONARY_LOCALE;
}
