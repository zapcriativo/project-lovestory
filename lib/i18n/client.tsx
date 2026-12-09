"use client";

import { createContext, useContext, useMemo, type ReactNode } from "react";
import { createT, type Messages, type Translator } from "@/lib/i18n/translate";

type Value = { locale: string; t: Translator };
const I18nContext = createContext<Value | null>(null);

/** Entrega o idioma e o dicionário aos client components. Fica no layout raiz. */
export function I18nProvider({ locale, messages, children }: { locale: string; messages: Messages; children: ReactNode }) {
  const value = useMemo(() => ({ locale, t: createT(messages, locale) }), [locale, messages]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

function useI18nValue(): Value {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useT/useLocale precisam do <I18nProvider> (app/layout.tsx).");
  return value;
}

/** Tradutor para client components: `const t = useT(); t("account.save")`. */
export function useT(): Translator {
  return useI18nValue().t;
}

/** Código do idioma ativo (para `Intl.*` no client). */
export function useLocale(): string {
  return useI18nValue().locale;
}
