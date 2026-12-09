"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setLanguage } from "@/lib/actions/languages";
import { cx, Icon } from "@/components/ui";
import { useLocale, useT } from "@/lib/i18n/client";
import { LANG_STORAGE_KEY, sameLanguage, shortLanguageCode, type LanguageOption } from "@/lib/i18n/languages";

/** Grava a escolha (cookie + perfil, no servidor), guarda uma cópia no aparelho (para o /offline) e recarrega a rota atual. */
export function useChooseLanguage() {
  const t = useT();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const choose = (code: string, done?: () => void) => {
    setError(null);
    startTransition(async () => {
      const result = await setLanguage(code).catch(() => ({ ok: false as const }));
      if (!result.ok) {
        setError(t("language.error"));
        return;
      }
      try {
        localStorage.setItem(LANG_STORAGE_KEY, code);
      } catch {}
      done?.();
      router.refresh();
    });
  };
  return { choose, pending, error };
}

/**
 * Seletor de idiomas. Mostra só os idiomas ativos (vêm do servidor), cada um no próprio idioma.
 *  - `variant="menu"` (topo): botão com globo + sigla ("PT") que abre a lista. Usa <details> (como o menu da conta):
 *    fecha ao tocar fora, com Esc (devolvendo o foco ao botão) e ao escolher.
 *  - `variant="list"` (/conta): todos os idiomas à vista, como botões.
 * Com um idioma só, não há o que escolher: não renderiza.
 */
export function LanguageSwitcher({ languages, variant = "menu", className }: { languages: LanguageOption[]; variant?: "menu" | "list"; className?: string }) {
  if (languages.length < 2) return null;
  return variant === "list" ? <LanguageList languages={languages} className={className} /> : <LanguageMenu languages={languages} className={className} />;
}

function LanguageMenu({ languages, className }: { languages: LanguageOption[]; className?: string }) {
  const t = useT();
  const locale = useLocale();
  const ref = useRef<HTMLDetailsElement>(null);
  const { choose, pending, error } = useChooseLanguage();

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const onPointer = (e: PointerEvent) => {
      if (details.open && !details.contains(e.target as Node)) details.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && details.open) {
        details.open = false;
        details.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const current = languages.find((l) => sameLanguage(l.code, locale));
  // Idioma sem cadastro ativo (ex.: acabou de ser desativado): mostra a sigla mesmo assim.
  const short = shortLanguageCode(current?.code ?? locale);

  return (
    <details ref={ref} className={cx("group relative", className)}>
      <summary
        className="flex cursor-pointer list-none items-center gap-1 rounded-lg p-2.5 text-cream hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose [&::-webkit-details-marker]:hidden"
        aria-label={`${t("language.menuAria")}: ${current?.nativeName ?? locale}`}
      >
        <Icon name="globe" className="size-5" />
        <span aria-hidden className={cx("text-xs font-semibold tracking-wide", pending && "opacity-60")}>
          {short}
        </span>
      </summary>
      <div className="absolute right-0 z-40 mt-2 w-52 overflow-hidden rounded-xl border border-line bg-plum shadow-2xl shadow-black/40">
        <p className="border-b border-line/70 px-4 py-2.5 text-xs font-semibold tracking-widest text-muted">{t("language.label")}</p>
        <ul>
          {languages.map((l) => {
            const active = sameLanguage(l.code, locale);
            return (
              <li key={l.code}>
                <button
                  type="button"
                  lang={l.code}
                  aria-current={active ? "true" : undefined}
                  disabled={pending}
                  onClick={() => (active ? ref.current?.removeAttribute("open") : choose(l.code, () => ref.current?.removeAttribute("open")))}
                  className={cx(
                    "flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left text-sm hover:bg-wine focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-rose disabled:opacity-60",
                    active ? "font-semibold text-rose" : "text-cream",
                  )}
                >
                  {l.nativeName}
                  {active && <Icon name="check" className="size-4 shrink-0" />}
                </button>
              </li>
            );
          })}
        </ul>
        {error && (
          <p role="alert" className="border-t border-line/70 px-4 py-2.5 text-xs text-rose">
            {error}
          </p>
        )}
      </div>
    </details>
  );
}

function LanguageList({ languages, className }: { languages: LanguageOption[]; className?: string }) {
  const t = useT();
  const locale = useLocale();
  const { choose, pending, error } = useChooseLanguage();
  return (
    <div className={className}>
      <div role="group" aria-label={t("language.menuAria")} className="flex flex-wrap gap-2">
        {languages.map((l) => {
          const active = sameLanguage(l.code, locale);
          return (
            <button
              key={l.code}
              type="button"
              lang={l.code}
              aria-pressed={active}
              disabled={pending}
              onClick={() => !active && choose(l.code)}
              className={cx(
                "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-60",
                active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70",
              )}
            >
              {active && <Icon name="check" className="size-4" />}
              {l.nativeName}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-rose">
          {error}
        </p>
      )}
    </div>
  );
}
