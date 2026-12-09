"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { removeTranslation } from "@/lib/actions/translations";

/** Remove a tradução (texto e narração) ou só a narração de um idioma, com confirmação. O original nunca é tocado. */
export function RemoveTranslationButton({
  storyId,
  language,
  languageName,
  hasText,
  hasNarration,
}: {
  storyId: string;
  language: string;
  languageName: string;
  hasText: boolean;
  hasNarration: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run(narrationOnly: boolean) {
    const message = narrationOnly
      ? `Remover só a narração em ${languageName}? O texto traduzido fica. Não dá para desfazer.`
      : `Remover a tradução em ${languageName}? Apaga o texto traduzido, o título/sinopse traduzidos e a narração desse idioma. O original não muda. Não dá para desfazer.`;
    if (!window.confirm(message)) return;
    setError(null);
    start(async () => {
      const r = await removeTranslation(storyId, language, { narrationOnly });
      if (r.ok) router.refresh();
      else setError(r.error);
    });
  }

  const link = "text-xs text-muted underline-offset-2 hover:text-rose hover:underline disabled:opacity-50";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-3 gap-y-1">
      {hasNarration && (
        <button type="button" onClick={() => run(true)} disabled={pending} className={link} aria-label={`Remover só a narração em ${languageName}`}>
          Remover narração
        </button>
      )}
      {(hasText || hasNarration) && (
        <button type="button" onClick={() => run(false)} disabled={pending} className={link} aria-label={`Remover a tradução em ${languageName}`}>
          {pending ? "Removendo…" : "Remover tradução"}
        </button>
      )}
      {error && (
        <span role="alert" className="text-xs text-rose">
          {error}
        </span>
      )}
    </span>
  );
}
