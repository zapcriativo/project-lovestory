"use client";

import { useChooseLanguage } from "@/components/language-switcher";
import { cx, Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import type { LanguageOption } from "@/lib/i18n/languages";

/**
 * "Também disponível em": os outros idiomas em que a história tem texto. Tocar troca o idioma do site (cookie + perfil)
 * e recarrega a página já nesse idioma, então a pessoa continua na mesma história.
 */
export function StoryLanguages({ languages, className }: { languages: LanguageOption[]; className?: string }) {
  const t = useT();
  const { choose, pending, error } = useChooseLanguage();
  if (!languages.length) return null;
  return (
    <div className={cx("space-y-2", className)}>
      <p className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-widest text-muted">
        <Icon name="globe" className="size-4" /> {t("language.alsoIn")}
      </p>
      <ul className="flex flex-wrap gap-2">
        {languages.map((l) => (
          <li key={l.code}>
            <button
              type="button"
              lang={l.code}
              disabled={pending}
              onClick={() => choose(l.code)}
              className="rounded-full border border-line px-3 py-1 text-xs text-cream hover:border-rose/60 focus-visible:outline-2 focus-visible:outline-rose disabled:opacity-60"
            >
              {l.nativeName}
            </button>
          </li>
        ))}
      </ul>
      {error && (
        <p role="alert" className="text-xs text-rose">
          {error}
        </p>
      )}
    </div>
  );
}
