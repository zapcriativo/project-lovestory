"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, eq, inArray, ne } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { characters, series, series_stories, stories } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import { positionsFor } from "@/lib/series";
import type { FormState } from "@/lib/actions/auth";
import type { AdminResult } from "@/lib/actions/admin-categories";

// Séries: só admin. Escritas como a admin logada (`withViewer`): o RLS de `series`/`series_stories` só deixa passar admin.
// A série é montada à mão agrupando histórias existentes (3 a 4, na prática); o acesso continua por história.
// Capa: prefixo `covers/`, chave `<id da série>/<timestamp>.<ext>`, servida por /media/covers/... (`coverUrl()`).

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_COVER_BYTES = 10 * 1024 * 1024;
/** Teto de histórias numa série (a prática é 3 a 4; o teto só evita abuso). */
const MAX_SERIES_STORIES = 20;

const seriesSchema = z.object({
  id: z.uuid().optional().or(z.literal("")),
  title: z.string().trim().min(1, "Título obrigatório.").max(120, "Título com no máximo 120 caracteres."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug só com letras minúsculas, números e hífen."),
  synopsis: z.string().trim().max(2000, "Sinopse com no máximo 2000 caracteres.").optional().default(""),
  cover_alt: z.string().trim().max(200).optional().default(""),
  /** Personagem ou casal dono (opcional). Vazio = série sem dono. */
  character_id: z.uuid().optional().or(z.literal("")),
  published: z.literal("on").optional(),
  sort_order: z.coerce.number().int().min(-1000).max(100000).optional().default(0),
});

/**
 * Cria/atualiza a série (metadados). Campos do formulário: id (vazio = nova), title, slug, synopsis, cover_alt,
 * character_id (dono: personagem ou casal; vazio = sem dono), published ("on" = publicada), sort_order. A capa vai por
 * `uploadSeriesCover` e as histórias por `setSeriesStories`. Ao criar, redireciona para /admin/series/<id>.
 * Erros: "Já existe uma série com esse slug.", "O dono da série não existe mais.".
 */
export async function saveSeries(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const parsed = seriesSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, published, cover_alt, character_id, ...fields } = parsed.data;

  if (character_id) {
    const [owner] = await withViewer(viewer.id, (tx) => tx.select({ id: characters.id }).from(characters).where(eq(characters.id, character_id)).limit(1));
    if (!owner) return { error: "O dono da série não existe mais." };
  }
  const row = { ...fields, cover_alt: cover_alt || null, character_id: character_id || null, published: published === "on" };

  let seriesId: string;
  try {
    seriesId = await withViewer(viewer.id, async (tx) => {
      const [saved] = id
        ? await tx.update(series).set(row).where(eq(series.id, id)).returning({ id: series.id })
        : await tx.insert(series).values(row).returning({ id: series.id });
      if (!saved) throw new Error("série não encontrada");
      return saved.id;
    });
  } catch (e) {
    const code = pgErrorCode(e);
    if (code === "23505") return { error: "Já existe uma série com esse slug." };
    if (code === "23503") return { error: "O dono da série não existe mais." };
    return { error: "Não foi possível salvar." };
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/series/${seriesId}`);
  return { success: "Série salva." };
}

/** Campo: id. Remove a série e os vínculos (as histórias ficam, soltas) e apaga a capa. Redireciona para /admin/series. */
export async function deleteSeries(formData: FormData) {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const [found] = await withViewer(viewer.id, (tx) => tx.select({ cover_path: series.cover_path }).from(series).where(eq(series.id, id)).limit(1));
  await withViewer(viewer.id, (tx) => tx.delete(series).where(eq(series.id, id)));
  if (found?.cover_path) await storage("covers").remove([found.cover_path]);
  revalidatePath("/", "layout");
  redirect("/admin/series");
}

const setStoriesSchema = z.object({
  seriesId: z.uuid(),
  storyIds: z.array(z.uuid()).max(MAX_SERIES_STORIES, `Uma série tem no máximo ${MAX_SERIES_STORIES} histórias.`),
});

/**
 * Define as histórias da série, NA ORDEM: `storyIds[0]` é a parte 1, `storyIds[1]` a parte 2... (posições consecutivas
 * a partir de 1). Serve para adicionar, remover (quem sai da lista sai da série) e reordenar numa chamada só; lista vazia
 * esvazia a série. Uma história só pode estar em uma série: se alguma já está em outra, recusa tudo e diz qual.
 * Aceita rascunhos/agendadas (as leitoras só veem as lançadas). Erros: "Dados inválidos.", "Série não encontrada.",
 * "História não encontrada.", "A história “X” já está na série “Y”.", "Há histórias repetidas na lista.".
 */
export async function setSeriesStories(input: { seriesId: string; storyIds: string[] }): Promise<AdminResult<{ count: number }>> {
  const viewer = await requireAdmin();
  const parsed = setStoriesSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Dados inválidos." };
  const { seriesId, storyIds } = parsed.data;
  if (new Set(storyIds).size !== storyIds.length) return { ok: false, error: "Há histórias repetidas na lista." };

  try {
    const outcome = await withViewer(viewer.id, async (tx): Promise<string | null> => {
      const [found] = await tx.select({ id: series.id }).from(series).where(eq(series.id, seriesId)).limit(1);
      if (!found) return "Série não encontrada.";
      if (storyIds.length) {
        const existing = await tx.select({ id: stories.id }).from(stories).where(inArray(stories.id, storyIds));
        if (existing.length !== storyIds.length) return "História não encontrada.";
        const taken = await tx
          .select({ title: stories.title, series_title: series.title })
          .from(series_stories)
          .innerJoin(stories, eq(stories.id, series_stories.story_id))
          .innerJoin(series, eq(series.id, series_stories.series_id))
          .where(and(inArray(series_stories.story_id, storyIds), ne(series_stories.series_id, seriesId)))
          .limit(1);
        if (taken[0]) return `A história “${taken[0].title}” já está na série “${taken[0].series_title}”.`;
      }
      // Reescreve o conjunto inteiro: apaga os vínculos da série e grava de novo com as posições 1..n.
      await tx.delete(series_stories).where(eq(series_stories.series_id, seriesId));
      if (storyIds.length) await tx.insert(series_stories).values(positionsFor(storyIds).map((p) => ({ ...p, series_id: seriesId })));
      return null;
    });
    if (outcome) return { ok: false, error: outcome };
  } catch (e) {
    // Outra admin colocou uma dessas histórias em outra série entre a checagem e a gravação.
    if (pgErrorCode(e) === "23505") return { ok: false, error: "Uma dessas histórias acabou de entrar em outra série. Recarregue e tente de novo." };
    return { ok: false, error: "Não foi possível salvar as histórias da série." };
  }
  revalidatePath("/", "layout");
  return { ok: true, count: storyIds.length };
}

// --- Capa -----------------------------------------------------------------------------

function extension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}

/**
 * Envia a capa da série. Campos: series_id, file (PNG/JPG/WEBP, até 10 MB; vai para `covers/`, e a antiga é apagada).
 * Erros: "Escolha uma imagem.", "Use PNG, JPG ou WEBP.", "Imagem grande demais (máximo 10 MB).", "Série não encontrada.".
 */
export async function uploadSeriesCover(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const seriesId = z.uuid().parse(formData.get("series_id"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha uma imagem." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "Use PNG, JPG ou WEBP." };
  if (file.size > MAX_COVER_BYTES) return { error: "Imagem grande demais (máximo 10 MB)." };

  const [found] = await withViewer(viewer.id, (tx) =>
    tx.select({ title: series.title, cover_path: series.cover_path, cover_alt: series.cover_alt }).from(series).where(eq(series.id, seriesId)).limit(1),
  );
  if (!found) return { error: "Série não encontrada." };

  const covers = storage("covers");
  const path = `${seriesId}/${Date.now()}.${extension(file)}`;
  const { error } = await covers.upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { error: "Falha ao salvar a capa." };

  let updated: { id: string }[] = [];
  try {
    updated = await withViewer(viewer.id, (tx) =>
      tx
        .update(series)
        .set({ cover_path: path, cover_alt: found.cover_alt || `Capa da série ${found.title}` })
        .where(eq(series.id, seriesId))
        .returning({ id: series.id }),
    );
  } catch {
    /* tratado abaixo */
  }
  if (!updated.length) {
    await covers.remove([path]);
    return { error: "Falha ao registrar a capa." };
  }
  if (found.cover_path) await covers.remove([found.cover_path]);
  revalidatePath("/", "layout");
  return { success: "Capa atualizada." };
}

/** Campo: series_id. Tira a capa (e apaga o arquivo). */
export async function removeSeriesCover(formData: FormData) {
  const viewer = await requireAdmin();
  const seriesId = z.uuid().parse(formData.get("series_id"));
  const [found] = await withViewer(viewer.id, (tx) => tx.select({ cover_path: series.cover_path }).from(series).where(eq(series.id, seriesId)).limit(1));
  await withViewer(viewer.id, (tx) => tx.update(series).set({ cover_path: null }).where(eq(series.id, seriesId)));
  if (found?.cover_path) await storage("covers").remove([found.cover_path]);
  revalidatePath("/", "layout");
}
