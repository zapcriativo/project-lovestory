import { LanguageSwitcher } from "@/components/language-switcher";
import { getEnabledLanguages } from "@/lib/i18n/server";

/** O seletor já com os idiomas ativos (lidos no servidor). Use nos layouts e páginas; o botão em si é `LanguageSwitcher`. */
export async function LanguageSwitcherSlot({ variant, className }: { variant?: "menu" | "list"; className?: string }) {
  const languages = await getEnabledLanguages();
  return <LanguageSwitcher languages={languages.map((l) => ({ code: l.code, nativeName: l.native_name }))} variant={variant} className={className} />;
}
