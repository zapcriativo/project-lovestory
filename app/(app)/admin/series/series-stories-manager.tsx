"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";
import { setSeriesStories } from "@/lib/actions/admin-series";
import { Badge, buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

export type SeriesStoryRow = {
  id: string;
  title: string;
  /** Texto de situação já pronto ("Rascunho", "Agendada · …", "Publicada"). */
  stateLabel: string;
  live: boolean;
};

const MAX_STORIES = 20;

/**
 * Gerenciador das histórias da série: lista ordenada (índice 0 = Parte 1) com subir/descer/remover, adicionar de uma lista
 * das histórias que ainda não estão em nenhuma série e "Salvar", que envia a lista COMPLETA e ORDENADA (`setSeriesStories`).
 */
export function SeriesStoriesManager({
  seriesId,
  stories,
  available,
}: {
  seriesId: string;
  stories: SeriesStoryRow[];
  available: SeriesStoryRow[];
}) {
  const savedIds = stories.map((s) => s.id);
  const [ids, setIds] = useState<string[]>(savedIds);
  const [toAdd, setToAdd] = useState("");
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  // Todas as histórias que a tela conhece (as da série e as livres), para mostrar título/situação de qualquer id da lista.
  const pool = useMemo(() => new Map([...available, ...stories].map((s) => [s.id, s])), [available, stories]);
  const rows = ids.flatMap((id) => pool.get(id) ?? []);
  const free = [...pool.values()].filter((s) => !ids.includes(s.id)).sort((a, b) => a.title.localeCompare(b.title, "pt-BR"));
  const dirty = ids.join(",") !== savedIds.join(",");
  const full = ids.length >= MAX_STORIES;

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= ids.length) return;
    const next = [...ids];
    [next[index], next[target]] = [next[target], next[index]];
    setIds(next);
    setMessage(null);
  };
  const remove = (id: string) => {
    setIds(ids.filter((x) => x !== id));
    setMessage(null);
  };
  const add = () => {
    if (!toAdd || full || ids.includes(toAdd)) return;
    setIds([...ids, toAdd]);
    setToAdd("");
    setMessage(null);
  };
  const save = () =>
    start(async () => {
      setMessage(null);
      const result = await setSeriesStories({ seriesId, storyIds: ids });
      setMessage(result.ok ? { success: `Salvo: ${result.count} ${result.count === 1 ? "história" : "histórias"} na série.` } : { error: result.error });
    });

  return (
    <section className="space-y-4" aria-labelledby="series-stories-title">
      <div className="space-y-1">
        <h2 id="series-stories-title" className="font-serif text-2xl text-cream">
          Histórias da série
        </h2>
        <p className="text-sm text-muted">
          A ordem da lista é a ordem das partes. Para as leitoras só contam as histórias já lançadas: rascunhos e agendadas não aparecem na série nem na
          numeração. Uma história só pode estar em uma série.
        </p>
      </div>

      {rows.length === 0 ? (
        <p className="rounded-xl border border-line/60 bg-plum px-5 py-6 text-center text-sm text-muted">Nenhuma história na série ainda. Adicione abaixo.</p>
      ) : (
        <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60" aria-label="Partes da série, em ordem">
          {rows.map((s, i) => (
            <li key={s.id} className="flex items-center gap-3 px-3 py-3 md:px-4">
              <div className="flex shrink-0 flex-col gap-1">
                <button
                  type="button"
                  onClick={() => move(i, -1)}
                  disabled={pending || i === 0}
                  aria-label={`Subir ${s.title}`}
                  className="rounded-md border border-line p-1 text-cream transition hover:border-rose/70 disabled:opacity-30 disabled:hover:border-line"
                >
                  <Icon name="arrow-down" className="size-4 rotate-180" />
                </button>
                <button
                  type="button"
                  onClick={() => move(i, 1)}
                  disabled={pending || i === rows.length - 1}
                  aria-label={`Descer ${s.title}`}
                  className="rounded-md border border-line p-1 text-cream transition hover:border-rose/70 disabled:opacity-30 disabled:hover:border-line"
                >
                  <Icon name="arrow-down" className="size-4" />
                </button>
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="text-xs font-semibold tracking-widest text-rose">PARTE {i + 1}</span>
                  <Badge tone={s.live ? "rose" : "muted"}>{s.stateLabel}</Badge>
                </p>
                <Link href={`/admin/historias/${s.id}`} className="block break-words text-cream hover:text-rose focus-visible:outline-2 focus-visible:outline-rose">
                  {s.title}
                </Link>
              </div>
              <button
                type="button"
                onClick={() => remove(s.id)}
                disabled={pending}
                aria-label={`Tirar ${s.title} da série`}
                className="shrink-0 rounded-md p-1.5 text-muted transition hover:text-rose disabled:opacity-40"
              >
                <Icon name="x" className="size-4" />
              </button>
            </li>
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-0 flex-1 basis-64 space-y-1.5">
          <span className="text-sm font-medium text-cream">Adicionar história</span>
          <select value={toAdd} onChange={(e) => setToAdd(e.target.value)} disabled={full || free.length === 0} className={inputStyles}>
            <option value="">{free.length === 0 ? "Nenhuma história livre" : "Escolher…"}</option>
            {free.map((s) => (
              <option key={s.id} value={s.id}>
                {s.title} · {s.stateLabel}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={add} disabled={!toAdd || full || pending} className={buttonStyles.outline}>
          Adicionar
        </button>
      </div>
      {full && <p className="text-xs text-amber">Uma série tem no máximo {MAX_STORIES} histórias.</p>}

      <FormMessage error={message?.error} success={message?.success} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={pending || !dirty} className={buttonStyles.primary}>
          {pending ? "Salvando…" : "Salvar histórias e ordem"}
        </button>
        <span className={cx("text-xs", dirty ? "text-amber" : "text-muted")} role="status">
          {dirty ? "Alterações ainda não salvas." : "Tudo salvo."}
        </span>
      </div>
    </section>
  );
}
