"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { brtInputToIso } from "@/lib/datetime";
import { seasonSchedule } from "@/lib/schedule";
import { countWords } from "@/lib/story-text";
import { buildCoverPrompt } from "@/lib/venice/cover-prompt";
import { generateCoverImages, veniceEnabled } from "@/lib/venice/client";
import type { FormState } from "@/lib/actions/auth";

// Todas as escritas usam a sessão da pessoa: o RLS só deixa passar admin.

const storySchema = z.object({
  id: z.uuid().optional().or(z.literal("")),
  title: z.string().trim().min(1, "Título obrigatório.").max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug só com letras minúsculas, números e hífen."),
  tagline: z.string().trim().max(200).optional(),
  synopsis: z.string().trim().max(2000).optional(),
  cover_brief: z.string().trim().max(1500).optional(),
  cover_alt: z.string().trim().max(200).optional(),
  tier: z.enum(["free", "premium"]),
  status: z.enum(["draft", "published"]),
  featured: z.literal("on").optional(),
  premiere_at: z.string().optional(),
  total_chapters: z.coerce.number().int().min(1).max(100),
});

export async function saveStory(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => k !== "tags"));
  const parsed = storySchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, featured, premiere_at, ...fields } = parsed.data;
  const tags = formData.getAll("tags").map(String);

  const supabase = await createClient();
  const row = {
    ...fields,
    tagline: fields.tagline || null,
    synopsis: fields.synopsis ?? "",
    cover_brief: fields.cover_brief || null,
    cover_alt: fields.cover_alt || null,
    featured: featured === "on",
    premiere_at: brtInputToIso(premiere_at),
  };

  const { data, error } = id
    ? await supabase.from("stories").update(row).eq("id", id).select("id").single()
    : await supabase.from("stories").insert(row).select("id").single();
  if (error) {
    return { error: error.code === "23505" ? "Já existe uma novelinha com esse slug." : "Não foi possível salvar." };
  }

  const storyId = data.id;
  await supabase.from("story_tags").delete().eq("story_id", storyId);
  if (tags.length) {
    await supabase.from("story_tags").insert(tags.map((tag_id) => ({ story_id: storyId, tag_id })));
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/historias/${storyId}`);
  return { success: "Novelinha salva." };
}

export async function deleteStory(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  await supabase.from("stories").delete().eq("id", id);
  revalidatePath("/", "layout");
  redirect("/admin");
}

/** Cria as linhas de capítulo que faltam e distribui as datas: estreia + segundas 19h. */
export async function scheduleSeason(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("premiere_at, total_chapters").eq("id", id).single();
  if (!story?.premiere_at) redirect(`/admin/historias/${id}?erro=estreia`);

  const dates = seasonSchedule(new Date(story.premiere_at), story.total_chapters);
  const { data: existing } = await supabase.from("chapters").select("id, number, title").eq("story_id", id);

  const rows = dates.map((date, i) => {
    const number = i + 1;
    const found = existing?.find((c) => c.number === number);
    return { story_id: id, number, title: found?.title ?? `Capítulo ${number}`, publish_at: date.toISOString() };
  });
  const { data: saved } = await supabase.from("chapters").upsert(rows, { onConflict: "story_id,number" }).select("id");
  if (saved?.length) {
    await supabase
      .from("chapter_contents")
      .upsert(saved.map((c) => ({ chapter_id: c.id })), { onConflict: "chapter_id", ignoreDuplicates: true });
  }
  revalidatePath("/", "layout");
  redirect(`/admin/historias/${id}?ok=agendada`);
}

export async function addChapter(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const { data: last } = await supabase.from("chapters").select("number").eq("story_id", id).order("number", { ascending: false }).limit(1).maybeSingle();
  const number = (last?.number ?? 0) + 1;
  const { data: chapter, error } = await supabase
    .from("chapters")
    .insert({ story_id: id, number, title: `Capítulo ${number}` })
    .select("id")
    .single();
  if (!error) await supabase.from("chapter_contents").insert({ chapter_id: chapter.id });
  revalidatePath("/admin", "layout");
  redirect(`/admin/historias/${id}/capitulos/${number}`);
}

const chapterSchema = z.object({
  chapter_id: z.uuid(),
  story_id: z.uuid(),
  title: z.string().trim().min(1, "Título obrigatório.").max(160),
  publish_at: z.string().optional(),
  body: z.string().max(100_000),
});

export async function saveChapter(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = chapterSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { chapter_id, title, publish_at, body } = parsed.data;

  const supabase = await createClient();
  const [{ error: e1 }, { error: e2 }] = await Promise.all([
    supabase.from("chapters").update({ title, publish_at: brtInputToIso(publish_at), word_count: countWords(body) }).eq("id", chapter_id),
    supabase.from("chapter_contents").upsert({ chapter_id, body }, { onConflict: "chapter_id" }),
  ]);
  if (e1 || e2) return { error: "Não foi possível salvar o capítulo." };
  revalidatePath("/", "layout");
  return { success: `Capítulo salvo · ${countWords(body)} palavras.` };
}

export async function deleteChapter(formData: FormData) {
  await requireAdmin();
  const chapterId = z.uuid().parse(formData.get("chapter_id"));
  const storyId = z.uuid().parse(formData.get("story_id"));
  const supabase = await createClient();
  const { data: assets } = await supabase.from("chapter_assets").select("path").eq("chapter_id", chapterId);
  if (assets?.length) await supabase.storage.from("chapter-media").remove(assets.map((a) => a.path));
  await supabase.from("chapters").delete().eq("id", chapterId);
  revalidatePath("/", "layout");
  redirect(`/admin/historias/${storyId}`);
}

// --- Mídia de capítulo -----------------------------------------------------------

const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

function extension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}

export async function uploadChapterAsset(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const chapterId = z.uuid().parse(formData.get("chapter_id"));
  const purpose = z.enum(["image", "audio", "ambient", "narration"]).parse(formData.get("purpose"));
  const caption = String(formData.get("caption") ?? "").trim().slice(0, 200) || null;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo." };

  const allowed = purpose === "image" ? IMAGE_TYPES : AUDIO_TYPES;
  if (!allowed.includes(file.type)) return { error: `Formato não aceito (${file.type || "desconhecido"}).` };

  const supabase = await createClient();
  const path = `${chapterId}/${randomUUID()}.${extension(file)}`;
  const { error: upErr } = await supabase.storage.from("chapter-media").upload(path, file, { contentType: file.type });
  if (upErr) return { error: "Falha no upload." };

  if (purpose === "narration") {
    const { data: old } = await supabase.from("chapters").select("narration_path").eq("id", chapterId).single();
    await supabase.from("chapters").update({ narration_path: path }).eq("id", chapterId);
    if (old?.narration_path) await supabase.storage.from("chapter-media").remove([old.narration_path]);
    revalidatePath("/", "layout");
    return { success: "Narração enviada." };
  }

  if (purpose === "ambient") {
    // Um som ambiente por capítulo.
    const { data: olds } = await supabase.from("chapter_assets").select("id, path").eq("chapter_id", chapterId).eq("kind", "ambient");
    if (olds?.length) {
      await supabase.storage.from("chapter-media").remove(olds.map((o) => o.path));
      await supabase.from("chapter_assets").delete().in("id", olds.map((o) => o.id));
    }
  }

  const { data: asset, error } = await supabase
    .from("chapter_assets")
    .insert({ chapter_id: chapterId, kind: purpose, path, caption: purpose === "ambient" ? (caption ?? "Som ambiente") : caption })
    .select("id")
    .single();
  if (error) return { error: "Falha ao registrar o arquivo." };
  revalidatePath("/", "layout");
  if (purpose === "ambient") return { success: "Som ambiente enviado. A leitora liga pelo botão no topo do capítulo." };
  return { success: `Enviado. Cole no texto: {{asset:${asset.id}}}` };
}

export async function deleteChapterAsset(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("asset_id"));
  const supabase = await createClient();
  const { data: asset } = await supabase.from("chapter_assets").select("path").eq("id", id).single();
  if (asset) await supabase.storage.from("chapter-media").remove([asset.path]);
  await supabase.from("chapter_assets").delete().eq("id", id);
  revalidatePath("/", "layout");
}

export async function removeNarration(formData: FormData) {
  await requireAdmin();
  const chapterId = z.uuid().parse(formData.get("chapter_id"));
  const supabase = await createClient();
  const { data: chapter } = await supabase.from("chapters").select("narration_path").eq("id", chapterId).single();
  if (chapter?.narration_path) await supabase.storage.from("chapter-media").remove([chapter.narration_path]);
  await supabase.from("chapters").update({ narration_path: null }).eq("id", chapterId);
  revalidatePath("/", "layout");
}

// --- Capas -------------------------------------------------------------------------

async function storeCover(storyId: string, data: Blob, ext: string, contentType: string) {
  const supabase = await createClient();
  const path = `${storyId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("covers").upload(path, data, { contentType, upsert: false });
  if (error) return { error: "Falha ao salvar a capa." };

  const { data: old } = await supabase.from("stories").select("cover_path").eq("id", storyId).single();
  await supabase.from("stories").update({ cover_path: path }).eq("id", storyId);
  if (old?.cover_path) await supabase.storage.from("covers").remove([old.cover_path]);
  revalidatePath("/", "layout");
  return { success: "Capa atualizada." };
}

export async function uploadCover(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha uma imagem." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "Use PNG, JPG ou WEBP." };
  return storeCover(storyId, file, extension(file), file.type);
}

export type GeneratedCovers = { images: string[]; prompt: string } | { error: string };

export async function generateCovers(storyId: string, brief: string): Promise<GeneratedCovers> {
  await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY para gerar capas." };
  const id = z.uuid().parse(storyId);
  const sceneBrief = z.string().trim().min(10, "Descreva a cena com mais detalhes.").max(1500).safeParse(brief);
  if (!sceneBrief.success) return { error: sceneBrief.error.issues[0].message };

  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("title, story_tags(tags(name))").eq("id", id).single();
  if (!story) return { error: "Novelinha não encontrada." };
  await supabase.from("stories").update({ cover_brief: sceneBrief.data }).eq("id", id);

  const tags = (story.story_tags as { tags: { name: string } | null }[]).flatMap((t) => (t.tags ? [t.tags.name] : []));
  const prompt = buildCoverPrompt({ title: story.title, brief: sceneBrief.data, tags });
  try {
    const images = await generateCoverImages(prompt, 2);
    if (!images.length) return { error: "A Venice não devolveu imagens. Tente de novo." };
    return { images: images.map((img) => `data:${img.mime};base64,${img.base64}`), prompt };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Falha ao gerar capa." };
  }
}

export async function saveGeneratedCover(storyId: string, dataUrl: string): Promise<FormState> {
  await requireAdmin();
  const id = z.uuid().parse(storyId);
  const match = dataUrl.match(/^data:(image\/(webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { error: "Imagem inválida." };
  const bytes = Buffer.from(match[3], "base64");
  if (bytes.byteLength > 10 * 1024 * 1024) return { error: "Imagem grande demais." };
  return storeCover(id, new Blob([bytes], { type: match[1] }), match[2] === "jpeg" ? "jpg" : match[2], match[1]);
}

// --- Tags --------------------------------------------------------------------------

const tagSchema = z.object({
  name: z.string().trim().min(1).max(40),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug inválido."),
  kind: z.enum(["representation", "style", "intensity"]),
  sort_order: z.coerce.number().int().default(0),
});

export async function createTag(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = tagSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const supabase = await createClient();
  const { error } = await supabase.from("tags").insert(parsed.data);
  if (error) return { error: error.code === "23505" ? "Slug já existe." : "Não foi possível criar." };
  revalidatePath("/", "layout");
  return { success: "Tag criada." };
}

export async function deleteTag(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  await supabase.from("tags").delete().eq("id", id);
  revalidatePath("/", "layout");
}
