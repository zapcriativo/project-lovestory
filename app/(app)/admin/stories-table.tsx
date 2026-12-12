"use client";

import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { setStoriesStatus } from "@/lib/actions/admin";
import { IntensityFlames } from "@/components/story-badges";
import { Badge, buttonStyles, cx } from "@/components/ui";
import { formatReleaseDate } from "@/lib/format";
import { languageBadgeCodes, shortCode } from "@/components/admin-translations";
import { durationLabel, intensityOf, launchLabel } from "@/components/story-meta";
import { BulkCoverDialog } from "./bulk-cover-dialog";
import { DeleteStoryButton } from "./historias/[id]/delete-story-button";
import type { getAdminStoryList } from "@/lib/data";

export type AdminStoryRow = Awaited<ReturnType<typeof getAdminStoryList>>[number] & {
  /** Capa já renderizada no servidor (StoryCover é um Server Component). */
  cover: ReactNode;
};

type Result = { changed: number; skipped: { id: string; title: string; reason: string }[]; error?: string } | null;

const checkboxClass = "size-4 cursor-pointer rounded border-line bg-plum accent-rose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose";

export function StoriesTable({ stories, nowIso }: { stories: AdminStoryRow[]; nowIso: string }) {
  const router = useRouter();
  const now = new Date(nowIso);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<Result>(null);
  const [pending, startTransition] = useTransition();
  const headerRef = useRef<HTMLInputElement>(null);
  const [coverItems, setCoverItems] = useState<{ id: string; title: string }[] | null>(null);

  // Ignora ids que sumiram da lista (ex.: excluída em outra aba) para a contagem nunca mentir.
  const validIds = useMemo(() => new Set(stories.map((s) => s.id)), [stories]);
  const ids = useMemo(() => [...selected].filter((id) => validIds.has(id)), [selected, validIds]);
  const allChecked = stories.length > 0 && ids.length === stories.length;
  const someChecked = ids.length > 0 && !allChecked;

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

  function toggleAll(on: boolean) {
    setSelected(on ? new Set(stories.map((s) => s.id)) : new Set());
  }

  function apply(status: "published" | "draft") {
    const n = ids.length;
    if (!n) return;
    const question = status === "published" ? `Publicar ${n} ${n === 1 ? "história" : "histórias"}?` : `Voltar ${n} ${n === 1 ? "história" : "histórias"} para rascunho?`;
    if (!window.confirm(question)) return;
    setResult(null);
    startTransition(async () => {
      try {
        const res = await setStoriesStatus({ ids, status });
        setResult({ changed: res.changed, skipped: res.skipped, error: res.ok ? undefined : (res.error ?? "Não foi possível alterar o status.") });
        if (res.ok) setSelected(new Set());
        router.refresh();
      } catch {
        setResult({ changed: 0, skipped: [], error: "Não foi possível alterar o status. Tente novamente." });
      }
    });
  }

  return (
    <div className="space-y-3">
      {coverItems && <BulkCoverDialog items={coverItems} onClose={() => setCoverItems(null)} />}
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
            {pending ? "Aplicando…" : "Publicar selecionadas"}
          </button>
          <button type="button" disabled={pending} onClick={() => apply("draft")} className={cx(buttonStyles.outline, "px-4 py-2 text-sm")}>
            {pending ? "Aplicando…" : "Voltar para rascunho"}
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => setCoverItems(stories.filter((s) => ids.includes(s.id)).map((s) => ({ id: s.id, title: s.title })))}
            className={cx(buttonStyles.outline, "px-4 py-2 text-sm")}
          >
            Refazer capa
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
                {result.changed} {result.changed === 1 ? "história alterada" : "histórias alteradas"}.
              </p>
            )}
            {result.skipped.length > 0 && (
              <div>
                <p className="font-medium">Não alteradas:</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {result.skipped.map((k) => (
                    <li key={k.id}>
                      {k.title}: {k.reason}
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
                  aria-label="Selecionar todas as histórias"
                  checked={allChecked}
                  disabled={!stories.length || pending}
                  onChange={(e) => toggleAll(e.target.checked)}
                />
              </th>
              <th className="px-4 py-3">Título</th>
              <th className="hidden px-4 py-3 md:table-cell">Tipo</th>
              <th className="hidden px-4 py-3 md:table-cell">Grátis</th>
              <th className="hidden px-4 py-3 md:table-cell">Intensidade</th>
              <th className="px-4 py-3">Status</th>
              <th className="hidden px-4 py-3 md:table-cell">Duração</th>
              <th className="hidden px-4 py-3 lg:table-cell">Lançamento</th>
              <th className="px-4 py-3">
                <span className="sr-only">Ações</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line/50 bg-plum/60">
            {!stories.length && (
              <tr>
                <td colSpan={9} className="px-4 py-8 text-center text-muted">
                  Nenhuma história ainda. Crie uma ou gere com IA.
                </td>
              </tr>
            )}
            {stories.map((s) => {
              const checked = selected.has(s.id);
              return (
                <tr key={s.id} className={cx("hover:bg-wine/60", checked && "bg-wine/50")}>
                  <td className="w-10 py-3 pl-4 pr-1 align-middle">
                    <input
                      type="checkbox"
                      className={checkboxClass}
                      aria-label={`Selecionar "${s.title}"`}
                      checked={checked}
                      disabled={pending}
                      onChange={(e) => toggle(s.id, e.target.checked)}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/admin/historias/${s.id}`} className="flex items-center gap-3">
                      {s.cover}
                      <span className="min-w-0">
                        <span className="block font-medium text-cream">{s.title}</span>
                        <span className="mt-1 flex flex-wrap items-center gap-1" aria-label={`Idiomas com texto: ${languageBadgeCodes(s.original_language, s.translated_languages).join(", ")}`}>
                          {languageBadgeCodes(s.original_language, s.translated_languages).map((code, i) => (
                            <span
                              key={code}
                              title={i === 0 ? `Idioma original: ${code}` : `Traduzida: ${code}`}
                              className={i === 0 ? "rounded border border-rose/50 px-1.5 text-[10px] font-semibold text-rose" : "rounded border border-line px-1.5 text-[10px] font-medium text-muted"}
                            >
                              {shortCode(code)}
                            </span>
                          ))}
                        </span>
                        <span className="mt-1 block text-xs text-muted md:hidden">
                          {s.format === "anonymous" ? "Conto anônimo" : "História"} · {s.point_of_view === "first" ? "1ª pessoa" : "3ª pessoa"}
                        </span>
                        {(s.always_free || s.is_free_now || intensityOf(s.tags)) && (
                          <span className="mt-1 flex flex-wrap items-center gap-1 md:hidden">
                            <IntensityFlames tags={s.tags} withLabel size="xs" />
                            {s.always_free && <Badge tone="lilac">Sempre grátis</Badge>}
                            {s.is_free_now && <Badge tone="amber">Grátis do mês</Badge>}
                          </span>
                        )}
                      </span>
                    </Link>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    <span className="block text-cream">{s.format === "anonymous" ? "Conto anônimo" : "História"}</span>
                    <span className="block text-xs text-muted">{s.point_of_view === "first" ? "1ª pessoa" : "3ª pessoa"}</span>
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {s.always_free || s.is_free_now ? (
                      <span className="flex flex-wrap gap-1">
                        {s.always_free && <Badge tone="lilac">Sempre grátis</Badge>}
                        {s.is_free_now && <Badge tone="amber">Do mês, agora</Badge>}
                      </span>
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {intensityOf(s.tags) ? <IntensityFlames tags={s.tags} withLabel size="xs" /> : <span className="text-muted">—</span>}
                  </td>
                  <td className="px-4 py-3">
                    {s.status === "draft" ? (
                      <Badge>Rascunho</Badge>
                    ) : !s.publish_at ? (
                      <Badge tone="amber">Sem data</Badge>
                    ) : new Date(s.publish_at) <= now ? (
                      <span className="whitespace-nowrap">
                        <Badge tone="rose">No ar</Badge>
                      </span>
                    ) : (
                      <span className="flex flex-col items-start gap-1">
                        <Badge tone="amber">Agendada</Badge>
                        <span className="whitespace-nowrap text-xs text-muted">{launchLabel(s.publish_at)}</span>
                      </span>
                    )}
                  </td>
                  <td className="hidden px-4 py-3 text-muted md:table-cell">
                    {s.word_count ? `${durationLabel(s)} · ${s.word_count.toLocaleString("pt-BR")} palavras` : "Sem texto"}
                    {s.has_narration ? " · narrada" : ""}
                  </td>
                  <td className="hidden px-4 py-3 text-muted lg:table-cell">{s.publish_at ? formatReleaseDate(s.publish_at) : "—"}</td>
                  <td className="px-4 py-3 text-right">
                    <span className="flex flex-col items-end gap-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
                      <Link href={`/admin/historias/${s.id}`} aria-label={`Editar "${s.title}"`} className={cx(buttonStyles.outline, "px-3 py-1.5 text-sm")}>
                        Editar
                      </Link>
                      {s.status === "draft" && <DeleteStoryButton id={s.id} title={s.title} compact />}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
