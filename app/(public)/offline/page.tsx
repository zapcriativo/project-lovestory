import type { Metadata } from "next";
import { OfflineMessage, type OfflineTexts } from "@/components/offline-message";
import { BUILTIN_LOCALES, dictionaryLocale } from "@/lib/i18n/config";
import { getLocale, getT } from "@/lib/i18n/server";
import { loadMessages } from "@/lib/i18n/messages";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.offline") };
}

// Esta página é guardada pelo service worker (HTML único para todo mundo, sem cookie): leva o texto dos 4 idiomas e o
// <OfflineMessage> escolhe no navegador. Só 3 chaves por idioma, então o HTML continua leve.
export default async function OfflinePage() {
  const [locale, ...dictionaries] = await Promise.all([getLocale(), ...BUILTIN_LOCALES.map((code) => loadMessages(code))]);
  const texts = Object.fromEntries(
    BUILTIN_LOCALES.map((code, i) => [code, { title: dictionaries[i].offline.title, text: dictionaries[i].offline.text, pageTitle: dictionaries[i].meta.offline }]),
  ) as OfflineTexts;
  return <OfflineMessage texts={texts} serverLocale={dictionaryLocale(locale)} />;
}
