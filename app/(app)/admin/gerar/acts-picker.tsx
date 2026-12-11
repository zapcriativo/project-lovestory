"use client";

import { useEffect, useRef, useState } from "react";
import { ACT_GROUP_LABELS, ACT_OPTIONS, DEFAULT_ACTS_COUNT, defaultActs, MAX_ACTS, TRIO_ACT_OPTIONS, type ActGroup } from "@/lib/ai/acts";
import { cx } from "@/components/ui";

type Intensity = "leve" | "media" | "intensa";

const LABELS = new Map([...ACT_OPTIONS, ...TRIO_ACT_OPTIONS].map((o) => [o.id, o.label]));
const COUPLE_GROUPS: ActGroup[] = ["oral", "posicao"];
const TRIO_GROUPS: ActGroup[] = ["trio"];

const INTENSITY_HELP: Record<Intensity, string> = {
  leve: "Leve: o texto só insinua, sem detalhes.",
  media: "Média: sensual e explícito na medida, sem exagero.",
  intensa: "Intensa: direto e detalhado.",
};

const iconButton =
  "inline-flex size-10 shrink-0 items-center justify-center rounded-lg border border-line text-cream transition hover:border-rose/70 hover:bg-rose/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose disabled:pointer-events-none disabled:opacity-35";
const textButton =
  "min-h-9 rounded-lg border border-line px-3 text-sm text-cream transition hover:border-rose/70 hover:bg-rose/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose";

/**
 * Seleção ordenada dos atos e posições da cena íntima. O estado fica no formulário (o resumo usa a lista); aqui só a
 * interface. `acts === null` = ainda não sorteou o padrão (o sorteio roda depois de montar, para não dar descompasso
 * de hidratação). Cada ato escolhido vira um <input type="hidden" name="acts"> NA ORDEM da lista.
 */
export function ActsPicker({ acts, onChange, intensity, menage = false }: { acts: string[] | null; onChange: (next: string[]) => void; intensity: Intensity; menage?: boolean }) {
  const list = acts ?? [];
  const options = menage ? TRIO_ACT_OPTIONS : ACT_OPTIONS;
  const groups = menage ? TRIO_GROUPS : COUPLE_GROUPS;
  const full = list.length >= MAX_ACTS;
  const [announce, setAnnounce] = useState("");
  // Depois de mover/remover, devolve o foco ao botão certo (a lista é reordenada e o React pode soltar o foco).
  const focusAfter = useRef<string | null>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    const el = target === "summary" ? summaryRef.current : document.querySelector<HTMLElement>(`[data-act-btn="${target}"]`);
    el?.focus();
  }, [acts]);

  const label = (id: string) => LABELS.get(id) ?? id;

  const move = (index: number, delta: -1 | 1) => {
    const to = index + delta;
    if (to < 0 || to >= list.length) return;
    const next = [...list];
    [next[index], next[to]] = [next[to], next[index]];
    const id = list[index];
    // Se o botão atingiu a ponta (fica desabilitado), o foco vai para o outro botão de mover.
    const atEdge = delta === -1 ? to === 0 : to === list.length - 1;
    focusAfter.current = `${id}-${atEdge ? (delta === -1 ? "down" : "up") : delta === -1 ? "up" : "down"}`;
    setAnnounce(`${label(id)} movido para a posição ${to + 1} de ${list.length}.`);
    onChange(next);
  };

  const remove = (index: number) => {
    const id = list[index];
    const next = list.filter((x) => x !== id);
    focusAfter.current = next.length ? `${next[Math.min(index, next.length - 1)]}-remove` : "summary";
    setAnnounce(`${label(id)} removido. ${next.length} ${next.length === 1 ? "ato escolhido" : "atos escolhidos"}.`);
    onChange(next);
  };

  const add = (id: string) => {
    if (list.includes(id)) return;
    if (full) {
      // Alterna um caractere invisível para o leitor de tela repetir o aviso se a pessoa tentar de novo.
      setAnnounce((prev) => `Limite de ${MAX_ACTS} atos e posições. Remova um para adicionar outro.${prev.endsWith("\u200b") ? "" : "\u200b"}`);
      return;
    }
    setAnnounce(`${label(id)} adicionado na posição ${list.length + 1}.`);
    onChange([...list, id]);
  };

  const reroll = () => {
    setAnnounce("Atos sorteados de novo.");
    onChange(defaultActs(Math.random, { menage }));
  };

  const clear = () => {
    focusAfter.current = "summary";
    setAnnounce("Lista limpa. Ao gerar, sorteamos os atos.");
    onChange([]);
  };

  return (
    <fieldset className="space-y-3 rounded-xl border border-line/60 bg-plum/40 p-4">
      <legend className="px-1 text-sm font-medium text-cream">Atos e posições da cena íntima</legend>
      <p className="text-xs text-muted">
        A cena percorre os atos nesta ordem. A intensidade define o quão explícito é o texto. {INTENSITY_HELP[intensity]}
      </p>
      {intensity === "leve" && (
        <p role="status" className="text-xs text-amber">
          Na intensidade leve, os atos serão apenas sugeridos no texto, sem detalhes.
        </p>
      )}

      {/* Um campo por ato, na ordem escolhida (o servidor lê `acts` repetido e respeita a ordem). */}
      {list.map((id) => (
        <input key={id} type="hidden" name="acts" value={id} />
      ))}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p ref={summaryRef} tabIndex={-1} className="text-sm text-cream outline-none">
          {acts === null
            ? "Sorteando o padrão…"
            : list.length === 0
              ? "Nenhum ato escolhido"
              : `${list.length} de ${MAX_ACTS} ${list.length === 1 ? "ato escolhido" : "atos escolhidos"}`}
        </p>
        <div className="flex gap-2">
          <button type="button" onClick={reroll} disabled={acts === null} className={textButton}>
            Sortear de novo
          </button>
          <button type="button" onClick={clear} disabled={list.length === 0} className={cx(textButton, "disabled:pointer-events-none disabled:opacity-40")}>
            Limpar
          </button>
        </div>
      </div>

      {acts !== null && list.length === 0 && (
        <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-xs text-muted">
          Sem escolha, ao gerar sorteamos {DEFAULT_ACTS_COUNT} atos e posições, sempre começando por sexo oral. Você pode adicionar abaixo.
        </p>
      )}

      {list.length > 0 && (
        <ol className="space-y-1.5" aria-label="Atos escolhidos, na ordem da cena">
          {list.map((id, i) => (
            <li key={id} className="flex items-center gap-2 rounded-lg border border-line bg-plum px-3 py-1.5">
              <span aria-hidden className="w-6 shrink-0 text-sm font-semibold text-rose">
                {i + 1}.
              </span>
              <span className="min-w-0 flex-1 text-sm text-cream">{label(id)}</span>
              <button
                type="button"
                data-act-btn={`${id}-up`}
                onClick={() => move(i, -1)}
                disabled={i === 0}
                aria-label={`Subir ${label(id)} para a posição ${i} da lista`}
                className={iconButton}
              >
                <span aria-hidden>↑</span>
              </button>
              <button
                type="button"
                data-act-btn={`${id}-down`}
                onClick={() => move(i, 1)}
                disabled={i === list.length - 1}
                aria-label={`Descer ${label(id)} para a posição ${i + 2} da lista`}
                className={iconButton}
              >
                <span aria-hidden>↓</span>
              </button>
              <button
                type="button"
                data-act-btn={`${id}-remove`}
                onClick={() => remove(i)}
                aria-label={`Remover ${label(id)} da lista`}
                className={iconButton}
              >
                <span aria-hidden>✕</span>
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="space-y-3 pt-1">
        {groups.map((group) => (
          <div key={group} role="group" aria-label={`Adicionar: ${ACT_GROUP_LABELS[group]}`} className="space-y-1.5">
            <p className="text-xs font-medium uppercase tracking-wide text-muted">{ACT_GROUP_LABELS[group]}</p>
            <div className="flex flex-wrap gap-2">
              {options.filter((o) => o.group === group).map((o) => {
                const chosen = list.includes(o.id);
                const blocked = !chosen && full;
                return (
                  <button
                    key={o.id}
                    type="button"
                    onClick={() => add(o.id)}
                    disabled={acts === null || chosen}
                    aria-disabled={blocked || undefined}
                    aria-label={chosen ? `${o.label} (já escolhido)` : blocked ? `${o.label} (limite de ${MAX_ACTS} atingido)` : `Adicionar ${o.label}`}
                    className={cx(
                      "min-h-9 rounded-full border px-3 py-1 text-sm transition focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose",
                      chosen ? "border-rose bg-rose/15 text-cream opacity-70" : "border-line text-cream hover:border-rose/70",
                      blocked && "cursor-not-allowed opacity-45 hover:border-line",
                    )}
                  >
                    {chosen && <span aria-hidden>✓ </span>}
                    {o.label}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {full && (
        <p role="status" className="text-xs text-amber">
          Limite de {MAX_ACTS} atos e posições. Remova um para adicionar outro.
        </p>
      )}
      <p className="text-xs text-muted">Opcional. Com a lista vazia, o sistema sorteia {DEFAULT_ACTS_COUNT}, o 1º sempre sexo oral.</p>
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
    </fieldset>
  );
}
