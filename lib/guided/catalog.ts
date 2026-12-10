import "server-only";
import { asc, eq, isNotNull } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { guided_acts, guided_lines, guided_music, guided_narrators } from "@/lib/db/schema";
import type { CatalogAct, CatalogLine, CatalogLinePart, CatalogMusic, GuidedCatalog } from "@/lib/guided/session";

// Leitura do catálogo do Prazer Guiado DENTRO de uma transação com o papel da pessoa (withViewer): o RLS decide o que
// volta (sem Premium, só as introduções entre as falas). Aqui só filtramos o que está publicado (o admin, que enxerga
// rascunho, monta a sessão com o mesmo conteúdo que a leitora).

type ActRow = typeof guided_acts.$inferSelect;
type LineRow = typeof guided_lines.$inferSelect;

export function toCatalogAct(a: ActRow): CatalogAct {
  return {
    id: a.id,
    slug: a.slug,
    name: a.name,
    phase: a.phase,
    category: a.category,
    furniture: a.furniture,
    tags: a.tags,
    toys: a.toys,
    requiredToy: a.required_toy,
    minSeconds: a.min_seconds,
    maxSeconds: a.max_seconds,
    imagePath: a.image_path,
    position: a.position,
  };
}

/** `audio_parts` do banco (jsonb) com o formato conferido: partes inválidas viram "sem partes" (a fala usa o arquivo único). */
export function parseAudioParts(raw: unknown): CatalogLinePart[] | null {
  if (!Array.isArray(raw) || !raw.length) return null;
  const parts: CatalogLinePart[] = [];
  for (const p of raw as Record<string, unknown>[]) {
    if (!p || typeof p !== "object") return null;
    const path = typeof p.path === "string" && p.path ? p.path : null;
    const seconds = Number(p.seconds);
    const music = p.music === "play" || p.music === "pause" ? p.music : null;
    if (!Number.isFinite(seconds) || seconds < 0 || (!path && !music)) return null;
    parts.push({ path, seconds, music, text: typeof p.text === "string" ? p.text : "" });
  }
  return parts;
}

export function toCatalogLine(l: LineRow): CatalogLine {
  return {
    id: l.id,
    actId: l.act_id,
    kind: l.kind,
    level: l.level,
    toy: l.toy,
    text: l.text,
    audioPath: l.audio_path,
    audioSeconds: l.audio_seconds === null ? null : Number(l.audio_seconds),
    audioParts: parseAudioParts(l.audio_parts),
    position: l.position,
  };
}

/** Catálogo publicado visível para quem está na transação. */
export async function loadGuidedCatalog(tx: Tx): Promise<GuidedCatalog> {
  const acts = await tx.select().from(guided_acts).where(eq(guided_acts.published, true)).orderBy(asc(guided_acts.position));
  const lines = await tx
    .select()
    .from(guided_lines)
    .where(eq(guided_lines.published, true))
    .orderBy(asc(guided_lines.position), asc(guided_lines.created_at));
  const music = await tx
    .select({ id: guided_music.id, title: guided_music.title, audioPath: guided_music.audio_path })
    .from(guided_music)
    .where(eq(guided_music.published, true))
    .orderBy(asc(guided_music.position));
  // Ato publicado cujas falas são rascunho fica sem falas aqui, e o plano o ignora.
  const actIds = new Set(acts.map((a) => a.id));
  return {
    acts: acts.map(toCatalogAct),
    lines: lines.filter((l) => !l.act_id || actIds.has(l.act_id)).map(toCatalogLine),
    music: music satisfies CatalogMusic[],
  };
}

/** Narradoras publicadas (a padrão primeiro). */
export async function loadGuidedNarrators(tx: Tx) {
  const rows = await tx.select().from(guided_narrators).where(eq(guided_narrators.published, true)).orderBy(asc(guided_narrators.sort_order), asc(guided_narrators.name));
  return rows.sort((a, b) => Number(b.is_default) - Number(a.is_default));
}

/** Narradora padrão (publicada ou não), para a narração das falas no admin. */
export async function loadDefaultNarrator(tx: Tx) {
  const [row] = await tx.select().from(guided_narrators).where(eq(guided_narrators.is_default, true)).limit(1);
  if (row) return row;
  const [any] = await tx.select().from(guided_narrators).where(isNotNull(guided_narrators.id)).orderBy(asc(guided_narrators.sort_order)).limit(1);
  return any ?? null;
}
