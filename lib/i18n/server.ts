import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { hasSessionCookie } from "@/lib/auth-session";
import { getLanguages, getViewer, type LanguageRow } from "@/lib/data";
import { BUILTIN_LOCALES, LANG_COOKIE, type Locale } from "@/lib/i18n/config";
import { loadMessages } from "@/lib/i18n/messages";
import { matchLocale, resolveLocale } from "@/lib/i18n/resolve";
import { createT, type Messages, type Translator } from "@/lib/i18n/translate";

/**
 * Idiomas ATIVOS do site (tabela `languages`, o que o admin liga/desliga em Configurações), na ordem do admin.
 * Cacheado por request. Se o banco não responde (ou a tabela ainda não existe), valem os 4 embutidos: o site nunca
 * deixa de abrir por causa do seletor.
 */
export const getEnabledLanguages = cache(async (): Promise<Pick<LanguageRow, "code" | "name" | "native_name">[]> => {
  try {
    const rows = await getLanguages({ enabledOnly: true });
    if (rows.length) return rows;
  } catch {
    // cai nos embutidos
  }
  return BUILTIN_LOCALES.map((code) => ({ code, name: code, native_name: BUILTIN_NATIVE_NAMES[code] }));
});

const BUILTIN_NATIVE_NAMES = { "pt-BR": "Português", en: "English", es: "Español", fr: "Français" } as const;

/**
 * Idioma da requisição: cookie `entrelinhas_lang` → `profiles.locale` (conta logada, aparelho novo) → Accept-Language
 * → pt-BR, sempre entre os idiomas ativos (idioma desativado no admin deixa de valer na hora).
 * Custo: o cookie válido resolve sem tocar no perfil; só quem não tem cookie E tem sessão carrega o perfil (que o
 * layout logado carrega de qualquer jeito, cacheado por request). Visitante não consulta perfil.
 * Ler cookie/cabeçalho faz a rota ser dinâmica (as telas logadas já eram).
 */
export const getLocale = cache(async (): Promise<Locale> => {
  const [store, h, enabled] = await Promise.all([cookies(), headers(), getEnabledLanguages()]);
  const available = enabled.map((l) => l.code);
  const cookie = store.get(LANG_COOKIE)?.value;
  if (cookie && matchLocale(cookie, available)) return resolveLocale({ cookie, available });

  let profile: string | null = null;
  if (hasSessionCookie(h)) {
    try {
      profile = (await getViewer())?.profile.locale ?? null;
    } catch {
      // sem perfil: segue para o Accept-Language
    }
  }
  return resolveLocale({ cookie, profile, acceptLanguage: h.get("accept-language"), available });
});

/** Dicionário em uso (para o provider dos client components). */
export const getMessages = cache(async (): Promise<Messages> => loadMessages(await getLocale()));

/** Tradutor do servidor: `const t = await getT(); t("nav.discover")`. */
export const getT = cache(async (): Promise<Translator> => {
  const locale = await getLocale();
  const [messages, fallback] = await Promise.all([loadMessages(locale), loadMessages("en")]);
  return createT(messages, locale, fallback);
});
