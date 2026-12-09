// Carregamento dos dicionários. Só o idioma em uso entra no pacote da página (import dinâmico).
import { dictionaryLocale, type BuiltinLocale } from "@/lib/i18n/config";
import type { Messages } from "@/lib/i18n/translate";

const loaders: Record<BuiltinLocale, () => Promise<Messages>> = {
  "pt-BR": () => import("@/messages/pt-BR").then((m) => m.default),
  en: () => import("@/messages/en").then((m) => m.default),
  es: () => import("@/messages/es").then((m) => m.default),
  fr: () => import("@/messages/fr").then((m) => m.default),
};

/** Dicionário do idioma (ou o em inglês, para idioma cadastrado sem dicionário). */
export function loadMessages(locale: string): Promise<Messages> {
  return loaders[dictionaryLocale(locale)]();
}
