// Utilidades puras dos idiomas na interface (client e server): rótulos do seletor e escolha do idioma sem servidor.
import { BUILTIN_LOCALES, LANG_COOKIE, type Locale } from "@/lib/i18n/config";
import { resolveLocale } from "@/lib/i18n/resolve";

/** Um idioma ativo como o seletor o mostra (nome no próprio idioma). */
export type LanguageOption = { code: string; nativeName: string };

/** Chave no `localStorage` com a última escolha (o /offline lê daqui: o service worker não enxerga cookie). */
export const LANG_STORAGE_KEY = LANG_COOKIE;

/** "pt-BR" → "PT", "zh-Hans" → "ZH": a sigla curta do botão do seletor. */
export function shortLanguageCode(code: string): string {
  return code.split("-")[0].toUpperCase();
}

/** Compara códigos sem diferenciar a caixa ("pt-br" é "pt-BR"). */
export function sameLanguage(a: string | null | undefined, b: string | null | undefined): boolean {
  return Boolean(a && b) && a!.toLowerCase() === b!.toLowerCase();
}

/**
 * Idioma da tela /offline (o service worker serve um HTML único, então a escolha é feita no navegador): a última
 * escolha da pessoa (`localStorage`) → idiomas do navegador → o do servidor (o que renderizou o HTML) → pt-BR.
 * Só vale um dos 4 idiomas com dicionário.
 */
export function pickOfflineLocale({ stored, navigatorLanguages, serverLocale }: { stored?: string | null; navigatorLanguages?: readonly string[] | null; serverLocale?: Locale }): Locale {
  const fallback = serverLocale && (BUILTIN_LOCALES as readonly string[]).includes(serverLocale) ? serverLocale : undefined;
  return resolveLocale({
    cookie: stored,
    acceptLanguage: navigatorLanguages?.length ? navigatorLanguages.join(",") : null,
    available: BUILTIN_LOCALES,
    fallback,
  });
}
