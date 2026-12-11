"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reorderCategories } from "@/lib/actions/admin-categories";
import { Badge, buttonStyles, cx, FormMessage, Icon } from "@/components/ui";
import { CategoryImagesDialog } from "./category-images-dialog";

type Item = { id: string; name: string; slug: string; published: boolean; sortOrder: number; publishedStories: number };

/** Lista de categorias com subir/descer: cada clique grava a nova ordem (`reorderCategories`) e recarrega a lista. */
export function CategoryList({ items: initial }: { items: Item[] }) {
  const router = useRouter();
  const [items, setItems] = useState(initial);
  const [source, setSource] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [selected, setSelected] = useState<string[]>([]);
  // `ids` fica no estado (referência estável) porque o diálogo refaz a estimativa quando ele muda.
  const [dialog, setDialog] = useState<{ ids: string[] | null; scopeLabel: string; allowOnlyMissing: boolean } | null>(null);

  // Dados novos do servidor (depois de salvar/criar/excluir em outra tela) substituem a lista local.
  if (source !== initial) {
    setSource(initial);
    setItems(initial);
  }

  const allSelected = items.length > 0 && items.every((i) => selected.includes(i.id));
  const toggle = (id: string) => setSelected((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));
  const chosen = items.filter((i) => selected.includes(i.id));

  const move = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= items.length) return;
    const previous = items;
    const next = [...items];
    [next[index], next[target]] = [next[target], next[index]];
    setItems(next);
    setError(null);
    start(async () => {
      const result = await reorderCategories({ ids: next.map((i) => i.id) });
      if (!result.ok) {
        setItems(previous);
        setError(result.error);
      } else {
        router.refresh();
      }
    });
  };

  if (items.length === 0) {
    return <p className="rounded-xl border border-line/60 bg-plum px-5 py-8 text-center text-muted">Nenhuma categoria ainda. Crie a primeira.</p>;
  }

  return (
    <div className="space-y-3">
      <FormMessage error={error} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm text-muted">
          <input
            type="checkbox"
            checked={allSelected}
            onChange={() => setSelected(allSelected ? [] : items.map((i) => i.id))}
            className="size-4 accent-rose"
          />
          Selecionar tudo{chosen.length > 0 ? ` (${chosen.length})` : ""}
        </label>
        <div className="flex flex-wrap gap-2">
          {chosen.length > 0 && (
            <button
              type="button"
              className={buttonStyles.outline}
              onClick={() =>
                setDialog({ ids: chosen.map((c) => c.id), scopeLabel: `${chosen.length} ${chosen.length === 1 ? "categoria selecionada" : "categorias selecionadas"}`, allowOnlyMissing: true })
              }
            >
              Gerar imagens das selecionadas
            </button>
          )}
          <button type="button" className={buttonStyles.primary} onClick={() => setDialog({ ids: null, scopeLabel: "todas as categorias", allowOnlyMissing: true })}>
            Gerar imagens com IA
          </button>
        </div>
      </div>
      <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60" aria-label="Categorias, na ordem em que aparecem">
        {items.map((c, i) => (
          <li key={c.id} className="flex items-center gap-3 px-3 py-3 md:px-4">
            <input
              type="checkbox"
              checked={selected.includes(c.id)}
              onChange={() => toggle(c.id)}
              aria-label={`Selecionar ${c.name}`}
              className="size-4 shrink-0 accent-rose"
            />
            <div className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                onClick={() => move(i, -1)}
                disabled={pending || i === 0}
                aria-label={`Subir ${c.name}`}
                className={cx("rounded-md border border-line p-1 text-cream transition hover:border-rose/70 disabled:opacity-30 disabled:hover:border-line")}
              >
                <Icon name="arrow-down" className="size-4 rotate-180" />
              </button>
              <button
                type="button"
                onClick={() => move(i, 1)}
                disabled={pending || i === items.length - 1}
                aria-label={`Descer ${c.name}`}
                className="rounded-md border border-line p-1 text-cream transition hover:border-rose/70 disabled:opacity-30 disabled:hover:border-line"
              >
                <Icon name="arrow-down" className="size-4" />
              </button>
            </div>
            <Link href={`/admin/categorias/${c.id}`} className="min-w-0 flex-1 space-y-0.5 rounded-md focus-visible:outline-2 focus-visible:outline-rose">
              <span className="block truncate font-medium text-cream">{c.name}</span>
              <code className="block truncate text-xs text-muted">/categoria/{c.slug}</code>
            </Link>
            <div className="flex shrink-0 flex-col items-end gap-1 text-xs text-muted md:flex-row md:items-center md:gap-4">
              {c.published ? <Badge tone="rose">Publicada</Badge> : <Badge>Rascunho</Badge>}
              <span className="whitespace-nowrap text-cream">
                {c.publishedStories} {c.publishedStories === 1 ? "história" : "histórias"}
              </span>
              <span className="whitespace-nowrap">ordem {c.sortOrder}</span>
              <button
                type="button"
                onClick={() => setDialog({ ids: [c.id], scopeLabel: c.name, allowOnlyMissing: false })}
                className="whitespace-nowrap rounded-md border border-line px-2 py-1 text-cream transition hover:border-rose/70 focus-visible:outline-2 focus-visible:outline-rose"
              >
                Gerar imagem
              </button>
            </div>
          </li>
        ))}
      </ol>
      <p className="text-xs text-muted">&ldquo;Histórias&rdquo; conta só as já lançadas. Só aparece para as leitoras se estiver publicada e tiver ao menos uma.</p>
      {dialog && <CategoryImagesDialog {...dialog} onClose={() => setDialog(null)} />}
    </div>
  );
}
