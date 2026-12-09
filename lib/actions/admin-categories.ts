"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { eq, inArray } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { categories } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import type { FormState } from "@/lib/actions/auth";

// Categorias (temas): só admin. Escritas como a admin logada (`withViewer`): o RLS de `categories` só deixa passar admin.
// A capa fica no prefixo `covers/` (como as das histórias), chave `<id da categoria>/<timestamp>.<ext>`, e sai pela rota
// pública /media/covers/... (`coverUrl()` em lib/data.ts). Nunca é regravada: cada troca é um arquivo novo.

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_COVER_BYTES = 10 * 1024 * 1024;

export type AdminResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const categorySchema = z.object({
  id: z.uuid().optional().or(z.literal("")),
  name: z.string().trim().min(1, "Nome obrigatório.").max(60, "Nome com no máximo 60 caracteres."),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug só com letras minúsculas, números e hífen."),
  description: z.string().trim().max(2000, "Descrição com no máximo 2000 caracteres.").optional().default(""),
  cover_alt: z.string().trim().max(200).optional().default(""),
  // Briefing base do "Gerar com IA": mesmos tetos do formulário de geração (tema 500, contexto 4000).
  brief_theme: z.string().trim().max(500, "Tema do briefing com no máximo 500 caracteres.").optional().default(""),
  brief_context: z.string().trim().max(4000, "Contexto do briefing com no máximo 4000 caracteres.").optional().default(""),
  published: z.literal("on").optional(),
  sort_order: z.coerce.number().int().min(-1000).max(100000).optional().default(0),
});

/**
 * Cria/atualiza a categoria. Campos do formulário: id (vazio = nova), name, slug, description, cover_alt, brief_theme,
 * brief_context, published ("on" = publicada; ausente = rascunho) e sort_order. A capa NÃO vai aqui: use
 * `uploadCategoryCover`. Ao criar, redireciona para /admin/categorias/<id>. Erros: "Já existe uma categoria com esse slug.".
 */
export async function saveCategory(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const parsed = categorySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, published, cover_alt, ...fields } = parsed.data;
  const row = { ...fields, cover_alt: cover_alt || null, published: published === "on" };

  let categoryId: string;
  try {
    categoryId = await withViewer(viewer.id, async (tx) => {
      const [saved] = id
        ? await tx.update(categories).set(row).where(eq(categories.id, id)).returning({ id: categories.id })
        : await tx.insert(categories).values(row).returning({ id: categories.id });
      if (!saved) throw new Error("categoria não encontrada");
      return saved.id;
    });
  } catch (e) {
    return { error: pgErrorCode(e) === "23505" ? "Já existe uma categoria com esse slug." : "Não foi possível salvar." };
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/categorias/${categoryId}`);
  return { success: "Categoria salva." };
}

/** Campo: id. Remove a categoria e os vínculos com as histórias (as histórias ficam) e apaga a capa. Redireciona para /admin/categorias. */
export async function deleteCategory(formData: FormData) {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const [category] = await withViewer(viewer.id, (tx) => tx.select({ cover_path: categories.cover_path }).from(categories).where(eq(categories.id, id)).limit(1));
  await withViewer(viewer.id, (tx) => tx.delete(categories).where(eq(categories.id, id)));
  if (category?.cover_path) await storage("covers").remove([category.cover_path]);
  revalidatePath("/", "layout");
  redirect("/admin/categorias");
}

const reorderSchema = z.object({ ids: z.array(z.uuid()).min(1).max(200) });

/**
 * Define a ordem das categorias: `ids` na ordem desejada (a primeira aparece primeiro). Grava `sort_order` 10, 20, 30...
 * nas listadas; as que ficarem de fora mantêm o valor atual. Erros: "Dados inválidos.", "Categoria não encontrada.".
 */
export async function reorderCategories(input: { ids: string[] }): Promise<AdminResult<{ count: number }>> {
  const viewer = await requireAdmin();
  const parsed = reorderSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const ids = [...new Set(parsed.data.ids)];

  try {
    const result = await withViewer(viewer.id, async (tx) => {
      const found = await tx.select({ id: categories.id }).from(categories).where(inArray(categories.id, ids));
      if (found.length !== ids.length) return false;
      for (const [i, id] of ids.entries()) await tx.update(categories).set({ sort_order: (i + 1) * 10 }).where(eq(categories.id, id));
      return true;
    });
    if (!result) return { ok: false, error: "Categoria não encontrada." };
  } catch {
    return { ok: false, error: "Não foi possível reordenar." };
  }
  revalidatePath("/", "layout");
  return { ok: true, count: ids.length };
}

// --- Capa -----------------------------------------------------------------------------

function extension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}

/**
 * Envia a capa da categoria. Campos: category_id, file (PNG/JPG/WEBP, até 10 MB; a capa vai para `covers/`, e a antiga é
 * apagada). Erros: "Escolha uma imagem.", "Use PNG, JPG ou WEBP.", "Imagem grande demais (máximo 10 MB).".
 */
export async function uploadCategoryCover(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const categoryId = z.uuid().parse(formData.get("category_id"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha uma imagem." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "Use PNG, JPG ou WEBP." };
  if (file.size > MAX_COVER_BYTES) return { error: "Imagem grande demais (máximo 10 MB)." };

  const [category] = await withViewer(viewer.id, (tx) =>
    tx.select({ name: categories.name, cover_path: categories.cover_path, cover_alt: categories.cover_alt }).from(categories).where(eq(categories.id, categoryId)).limit(1),
  );
  if (!category) return { error: "Categoria não encontrada." };

  const covers = storage("covers");
  const path = `${categoryId}/${Date.now()}.${extension(file)}`;
  const { error } = await covers.upload(path, file, { contentType: file.type, upsert: false });
  if (error) return { error: "Falha ao salvar a capa." };

  let updated: { id: string }[] = [];
  try {
    updated = await withViewer(viewer.id, (tx) =>
      tx
        .update(categories)
        .set({ cover_path: path, cover_alt: category.cover_alt || `Capa da categoria ${category.name}` })
        .where(eq(categories.id, categoryId))
        .returning({ id: categories.id }),
    );
  } catch {
    /* tratado abaixo */
  }
  if (!updated.length) {
    await covers.remove([path]);
    return { error: "Falha ao registrar a capa." };
  }
  if (category.cover_path) await covers.remove([category.cover_path]);
  revalidatePath("/", "layout");
  return { success: "Capa atualizada." };
}

/** Campo: category_id. Tira a capa (e apaga o arquivo). */
export async function removeCategoryCover(formData: FormData) {
  const viewer = await requireAdmin();
  const categoryId = z.uuid().parse(formData.get("category_id"));
  const [category] = await withViewer(viewer.id, (tx) => tx.select({ cover_path: categories.cover_path }).from(categories).where(eq(categories.id, categoryId)).limit(1));
  await withViewer(viewer.id, (tx) => tx.update(categories).set({ cover_path: null }).where(eq(categories.id, categoryId)));
  if (category?.cover_path) await storage("covers").remove([category.cover_path]);
  revalidatePath("/", "layout");
}
