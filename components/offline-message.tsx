"use client";

import { useEffect, useSyncExternalStore } from "react";
import { BUILTIN_LOCALES, type BuiltinLocale } from "@/lib/i18n/config";
import { LANG_STORAGE_KEY, pickOfflineLocale } from "@/lib/i18n/languages";

export type OfflineTexts = Record<BuiltinLocale, { title: string; text: string; pageTitle: string }>;

// O service worker serve sempre o mesmo HTML de /offline e não lê cookie. Por isso a página traz o texto dos 4 idiomas
// (poucas linhas) e é o navegador quem escolhe: última escolha salva no aparelho → idiomas do navegador → idioma do servidor.
const subscribe = () => () => {};

function readChoice(serverLocale: string): string {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(LANG_STORAGE_KEY);
  } catch {}
  return pickOfflineLocale({ stored, navigatorLanguages: navigator.languages?.length ? navigator.languages : [navigator.language], serverLocale });
}

export function OfflineMessage({ texts, serverLocale }: { texts: OfflineTexts; serverLocale: string }) {
  // No servidor (e na hidratação) vale o idioma que renderizou o HTML; depois, a escolha do navegador.
  const locale = useSyncExternalStore(subscribe, () => readChoice(serverLocale), () => serverLocale);
  const current = texts[(BUILTIN_LOCALES as readonly string[]).includes(locale) ? (locale as BuiltinLocale) : "pt-BR"];

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = `${current.pageTitle} · Entrelinhas`;
  }, [locale, current.pageTitle]);

  return (
    <div className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-4 py-16 text-center">
      <h1 className="font-serif text-4xl text-cream">{current.title}</h1>
      <p className="text-muted">{current.text}</p>
    </div>
  );
}
