// Regra pura da mudança de status em lote (admin): quais histórias mudam e quais ficam de fora, com o motivo.
// Publicar exige texto salvo; sem publish_at, a publicação em lote é imediata (publish_at = agora, decisão do PO).
// Com publish_at (passado ou futuro) a data é mantida. Só vale no lote: saveStory/scheduleStory seguem exigindo data.

export type BulkStatus = "published" | "draft";

export type BulkStoryRow = { id: string; title: string; status: string; publish_at: string | null; body: string | null };
export type BulkSkip = { id: string; title: string; reason: string };

export const BULK_REASONS = {
  notFound: "história não encontrada",
  alreadyPublished: "já estava publicada",
  alreadyDraft: "já estava em rascunho",
  noText: "sem texto",
} as const;

/** Separa o que muda (`changeIds`) do que fica de fora (`skipped`), na ordem de `ids`. */
export function planStatusChange(ids: string[], rows: BulkStoryRow[], target: BulkStatus): { changeIds: string[]; setNowIds: string[]; skipped: BulkSkip[] } {
  const byId = new Map(rows.map((r) => [r.id, r]));
  const changeIds: string[] = [];
  /** Subconjunto de changeIds que está sendo publicado sem data: recebe publish_at = agora. */
  const setNowIds: string[] = [];
  const skipped: BulkSkip[] = [];
  for (const id of ids) {
    const row = byId.get(id);
    if (!row) {
      skipped.push({ id, title: "", reason: BULK_REASONS.notFound });
      continue;
    }
    if (row.status === target) {
      skipped.push({ id, title: row.title, reason: target === "published" ? BULK_REASONS.alreadyPublished : BULK_REASONS.alreadyDraft });
      continue;
    }
    if (target === "published") {
      if (!row.body?.trim()) {
        skipped.push({ id, title: row.title, reason: BULK_REASONS.noText });
        continue;
      }
      if (!row.publish_at) setNowIds.push(id);
    }
    changeIds.push(id);
  }
  return { changeIds, setNowIds, skipped };
}
