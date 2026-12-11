"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { estimateCharacterAvatars, generateCharacterAvatarsBatch, setCharactersStatus } from "@/lib/actions/admin-characters-bulk";
import { BulkImagesDialog } from "@/components/admin-bulk-images-dialog";
import { Badge, buttonStyles, cx } from "@/components/ui";

export type AdminCharacterRow = {
  id: string;
  name: string;
  kind: string;
  status: string;
  hasAvatar: boolean;
  facts: string;
  /** Origem já formatada (bandeira + país), "" se não houver. */
  origins: string;
  publishedStories: number;
  /** Avatar já renderizado no servidor (CharacterAvatar é um Server Component). */
  avatar: ReactNode;
};

type Result = { changed: number; skipped: { id: string; name: string; reason: string }[]; error?: string } | null;
type Dialog = { ids: string[] | null; scopeLabel: string; onlyMissing: boolean } | null;

const checkboxClass = "size-4 cursor-pointer rounded border-line bg-plum accent-rose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose";

/** Lista de personagens com seleção, publicar/despublicar em lote e geração de avatares com custo confirmado. Sem paginação nem filtro: "selecionar tudo" cobre todas as linhas. */
export function CharactersTable({ characters }: { characters: AdminCharacterRow[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Result>(null);
  const [pending, startTransition] = useTransition();
  const [dialog, setDialog] = useState<Dialog>(null);
  const headerRef = useRef<HTMLInputElement>(null);

  const validIds = useMemo(() => new Set(characters.map((c) => c.id)), [characters]);
  const ids = useMemo(() => [...selected].filter((id) => validIds.has(id)), [selected, validIds]);
  const allChecked = characters.length > 0 && ids.length === characters.length;
  const someChecked = ids.length > 0 && !allChecked;
  const missing = characters.filter((c) => !c.hasAvatar).length;

  useEffect(() => {
    if (headerRef.current) headerRef.current.indeterminate = someChecked;
  }, [someChecked]);

  function toggle(id: string, on: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }
  const toggleAll = (on: boolean) => setSelected(on ? new Set(characters.map((c) => c.id)) : new Set());

  function apply(status: "published" | "draft") {
    const n = ids.length;
    if (!n) return;
    const noun = n === 1 ? "personagem" : "personagens";
    const question = status === "published" ? `Publicar ${n} ${noun}?` : `Voltar ${n} ${noun} para rascunho?`;
    if (!window.confirm(question)) return;
    setResult(null);
    startTransition(async () => {
      try {
        const res = await setCharactersStatus({ ids, status });
        setResult({ changed: res.changed, skipped: res.skipped, error: res.ok ? undefined : (res.error ?? "Não foi possível alterar o status.") });
        if (res.ok) setSelected(new Set());
        router.refresh();
      } catch {
        setResult({ changed: 0, skipped: [], error: "Não foi possível alterar o status. Tente novamente." });
      }
    });
  }

  const openRow = (c: AdminCharacterRow) => setDialog({ ids: [c.id], scopeLabel: c.name, onlyMissing: false });
  const openSelected = () => setDialog({ ids, scopeLabel: `${ids.length} ${ids.length === 1 ? "personagem selecionada" : "personagens selecionadas"}`, onlyMissing: true });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          className={buttonStyles.outline}
          disabled={pending}
          onClick={() => setDialog({ ids: null, scopeLabel: `todas as personagens sem avatar (${missing})`, onlyMissing: true })}
        >
          Gerar avatares que faltam{missing > 0 ? ` (${missing})` : ""}
        </button>
      </div>

      {ids.length > 0 && (
        <div
          role="toolbar"
          aria-label="Ações em lote"
          className="sticky bottom-20 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-rose/40 bg-wine p-3 shadow-lg shadow-night/50 md:bottom-4"
        >
          <span className="mr-auto text-sm font-medium text-cream" aria-live="polite">
            {ids.length} {ids.length === 1 ? "selecionada" : "selecionadas"}
          </span>
          <button type="button" disabled={pending} onClick={() => apply("published")} className={cx(buttonStyles.primary, "px-4 py-2 text-sm")}>
            {pending ? "Aplicando…" : "Publicar"}
          </button>
          <button type="button" disabled={pending} onClick={() => apply("draft")} className={cx(buttonStyles.outline, "px-4 py-2 text-sm")}>
            {pending ? "Aplicando…" : "Voltar para rascunho"}
          </button>
          <button type="button" disabled={pending} onClick={openSelected} className={cx(buttonStyles.outline, "px-4 py-2 text-sm")}>
            Gerar avatares das selecionadas
          </button>
          <button type="button" disabled={pending} onClick={() => toggleAll(false)} className={cx(buttonStyles.ghost, "text-sm")}>
            Limpar seleção
          </button>
        </div>
      )}

      <div role="status" aria-live="polite">
        {result && (
          <div className={cx("space-y-2 rounded-lg border px-3 py-2 text-sm", result.error ? "border-rose/40 bg-rose/10 text-rose" : "border-amber/40 bg-amber/10 text-amber")}>
            {result.error ? (
              <p role="alert">{result.error}</p>
            ) : (
              <p>
                {result.changed} {result.changed === 1 ? "personagem alterada" : "personagens alteradas"}.
              </p>
            )}
            {result.skipped.length > 0 && (
              <div>
                <p className="font-medium">Não alteradas:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {result.skipped.map((k) => (
                    <li key={k.id}>
                      {k.name}: {k.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-line/60">
        <table className="w-full text-sm">
          <thead className="bg-wine text-left text-xs uppercase tracking-wider text-muted">
            <tr>
              <th className="w-10 py-3 pl-4 pr-1">
                <input
                  ref={headerRef}
                  type="checkbox"
                  className={checkboxClass}
                  aria-label="Selecionar todas as personagens"
                  checked={allChecked}
                  disabled={!characters.length || pending}
                  onChange={(e) => toggleAll(e.target.checked)}
                />
              </th>
              <th className="px-4 py-3">Personagem</th>
              <th className="hidden px-4 py-3 md:table-cell">Tipo</th>
              <th className="hidden px-4 py-3 md:table-cell">Origem</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Histórias</th>
              <th className="px-4 py-3">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {characters.length === 0 && (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-muted">
                  Nenhuma personagem ainda.
                </td>
              </tr>
            )}
            {characters.map((c) => {
              const checked = selected.has(c.id);
              return (
                <tr key={c.id} className={cx("hover:bg-wine/60", checked && "bg-wine/50")}>
                  <td className="w-10 py-3 pl-4 pr-1 align-middle">
                    <input
                      type="checkbox"
                      className={checkboxClass}
                      aria-label={`Selecionar ${c.name}`}
                      checked={checked}
                      disabled={pending}
                      onChange={(e) => toggle(c.id, e.target.checked)}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/admin/personagens/${c.id}`} className="flex items-center gap-3">
                      {c.avatar}
                      <span className="min-w-0">
                        <span className="block font-medium text-cream">{c.name}</span>
                        {c.facts && <span className="block text-xs text-muted">{c.facts}</span>}
                        {!c.hasAvatar && <span className="block text-xs text-amber">Sem avatar</span>}
                      </span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">{c.kind === "couple" ? "Casal" : "Individual"}</td>
                  <td className="hidden px-4 py-3 md:table-cell">{c.origins || "—"}</td>
                  <td className="px-4 py-3">{c.status === "draft" ? <Badge>Rascunho</Badge> : "Publicada"}</td>
                  <td className="px-4 py-3 text-right text-cream">{c.publishedStories}</td>
                  <td className="px-4 py-3 text-right">
                    <span className="flex flex-col items-end gap-2 sm:flex-row sm:items-center sm:justify-end">
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => openRow(c)}
                        aria-label={`Gerar avatar de ${c.name}`}
                        className={cx(buttonStyles.outline, "whitespace-nowrap px-3 py-1.5 text-sm")}
                      >
                        Gerar avatar
                      </button>
                      <Link href={`/admin/personagens/${c.id}`} aria-label={`Editar ${c.name}`} className={cx(buttonStyles.outline, "px-3 py-1.5 text-sm")}>
                        Editar
                      </Link>
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {dialog && (
        <BulkImagesDialog
          ids={dialog.ids}
          title="Gerar avatares com IA"
          description="Avatar 1:1 em gouache para:"
          scopeLabel={dialog.scopeLabel}
          nounPlural="personagens"
          onlyMissingLabel="Só personagens sem avatar"
          allowOnlyMissing
          // Escopo de uma linha: a pessoa pediu essa, tenha avatar ou não; o diálogo ainda deixa marcar a opção.
          initialOnlyMissing={dialog.onlyMissing}
          onClose={() => setDialog(null)}
          estimate={async (scope, onlyMissing) => {
            const r = await estimateCharacterAvatars({ ...(scope ? { characterIds: scope } : {}), onlyMissing });
            if (!r.ok) return r;
            return { ok: true, model: r.model, perItemUsd: r.perImageUsd, worstCasePerItemUsd: r.worstCasePerImageUsd, items: r.items, count: r.count, totalUsd: r.totalUsd };
          }}
          generateOne={(item, onlyMissing) => generateCharacterAvatarsBatch({ characterIds: [item.id], onlyMissing, confirmedCostUsd: item.costUsd })}
        />
      )}
    </div>
  );
}
