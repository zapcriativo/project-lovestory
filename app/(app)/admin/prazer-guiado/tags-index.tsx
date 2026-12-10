"use client";

import { useEffect, useRef, useState } from "react";
import { GUIDED_TAGS, tagInsertText, type GuidedTag } from "@/lib/guided/options";
import { cx } from "@/components/ui";

const GROUP_TITLES: Record<string, string> = { som: "Sons", pausa: "Pausa", musica: "Música" };

/** Copia para a área de transferência; qualquer falha é silenciosa (devolve false). */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/**
 * Índice das [marcas] das falas, sempre visível no topo do admin do Prazer Guiado. Lê `GUIDED_TAGS` (uma marca nova
 * aparece sozinha). Clicar no chip copia a marca.
 */
export function TagsIndex() {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const groups = [...new Set(GUIDED_TAGS.map((t) => t.group))].map((g) => ({ id: g, title: GROUP_TITLES[g] ?? g, tags: GUIDED_TAGS.filter((t) => t.group === g) as readonly GuidedTag[] }));

  const copy = async (t: GuidedTag) => {
    if (!(await copyText(tagInsertText(t)))) return;
    setCopied(t.tag);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(null), 1600);
  };

  return (
    <section aria-labelledby="tags-index-title" className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-4">
      <div className="space-y-1">
        <h2 id="tags-index-title" className="text-sm font-semibold text-cream">
          Marcas das falas
        </h2>
        <p className="text-xs text-muted">Escreva a marca dentro do texto da fala. As marcas de música e de silêncio não vão para a voz. Toque numa marca para copiar (no silêncio, troque o X pelos segundos).</p>
      </div>
      <div className="grid gap-x-6 gap-y-3 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g.id} className="min-w-0 space-y-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{g.title}</h3>
            <ul className="space-y-1.5">
              {g.tags.map((t) => (
                <li key={t.tag} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <button
                    type="button"
                    onClick={() => void copy(t)}
                    aria-label={`Copiar ${tagInsertText(t)} (${t.label})`}
                    className={cx(
                      "rounded-full border px-2.5 py-0.5 font-mono text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose",
                      copied === t.tag ? "border-rose bg-rose text-night" : "border-line bg-night/60 text-cream hover:border-rose/70",
                    )}
                  >
                    {copied === t.tag ? "Copiado" : t.tag}
                  </button>
                  <span className="min-w-0 text-xs text-muted">
                    <span className="text-cream">{t.label}</span> · {t.hint}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <p role="status" aria-live="polite" className="sr-only">
        {copied ? `${copied} copiado` : ""}
      </p>
    </section>
  );
}
