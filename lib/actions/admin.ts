"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { brtInputToIso } from "@/lib/datetime";
import { clampFreeWindow, freeMonthClashMessage, monthWindow, monthWindowFor } from "@/lib/schedule";
import { countWords, sampleCut } from "@/lib/story-text";
import { mp3DurationSeconds } from "@/lib/mp3";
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
  status: z.enum(["draft", "published"]),
  featured: z.literal("on").optional(),
  /** Lançamento: <input type="datetime-local"> em horário de Brasília. Vazio = sem data. */
  publish_at: z.string().optional(),
  /** Duração alvo em minutos (opcional; informativa em histórias escritas à mão). */
  target_minutes: z.union([z.literal(""), z.coerce.number().int().min(1).max(180)]).optional(),
});

const castEntrySchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(protagonist|supporting)$/i, "Elenco inválido.")
  .transform((v) => {
    const [characterId, role] = v.split(":");
    return { characterId, role: role as "protagonist" | "supporting" };
  });

const PUBLISH_NEEDS = "Para publicar, a história precisa de texto e de data de lançamento.";

/** Publicar exige texto salvo e publish_at. */
async function canPublish(supabase: Awaited<ReturnType<typeof createClient>>, storyId: string | null, publishAt: string | null) {
  if (!publishAt || !storyId) return false;
  const { data } = await supabase.from("story_contents").select("body").eq("story_id", storyId).maybeSingle();
  return Boolean(data?.body?.trim());
}

/**
 * Cria/atualiza a história (metadados). Campos: id, title, slug, tagline, synopsis, cover_brief, cover_alt,
 * status (draft|published), featured ("on"), publish_at (datetime-local BRT), target_minutes, `tags` repetido
 * (ids) e `cast` repetido ("<characterId>:<protagonist|supporting>"; `cast_edited` sem `cast` = limpar elenco).
 * Publicar exige texto e publish_at. O texto é salvo por saveStoryText.
 */
export async function saveStory(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => k !== "tags" && k !== "cast"));
  const parsed = storySchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, featured, publish_at, target_minutes, ...fields } = parsed.data;
  const tags = formData.getAll("tags").map(String);
  // Elenco: campo `cast` repetido, cada um "<characterId>:<protagonist|supporting>". Sem nenhum `cast` nem
  // `cast_edited`, o elenco atual fica como está (formulários antigos não apagam vínculos).
  const castParsed = z.array(castEntrySchema).max(12, "Elenco com no máximo 12 personagens.").safeParse(formData.getAll("cast").map(String));
  if (!castParsed.success) return { error: castParsed.error.issues[0]?.message ?? "Elenco inválido." };
  const touchCast = formData.has("cast") || formData.has("cast_edited");
  const cast = [...new Map(castParsed.data.map((c) => [c.characterId, c])).values()];

  const supabase = await createClient();
  const publishAt = brtInputToIso(publish_at);
  if (fields.status === "published" && !(await canPublish(supabase, id || null, publishAt))) return { error: PUBLISH_NEEDS };

  const row = {
    ...fields,
    tagline: fields.tagline || null,
    synopsis: fields.synopsis ?? "",
    cover_brief: fields.cover_brief || null,
    cover_alt: fields.cover_alt || null,
    featured: featured === "on",
    publish_at: publishAt,
    target_minutes: typeof target_minutes === "number" ? target_minutes : null,
  };

  const { data, error } = id
    ? await supabase.from("stories").update(row).eq("id", id).select("id").single()
    : await supabase.from("stories").insert(row).select("id").single();
  if (error) {
    return { error: error.code === "23505" ? "Já existe uma história com esse slug." : "Não foi possível salvar." };
  }

  const storyId = data.id;
  await supabase.from("story_contents").upsert({ story_id: storyId }, { onConflict: "story_id", ignoreDuplicates: true });
  await supabase.from("story_tags").delete().eq("story_id", storyId);
  if (tags.length) {
    await supabase.from("story_tags").insert(tags.map((tag_id) => ({ story_id: storyId, tag_id })));
  }

  if (touchCast) {
    await supabase.from("story_characters").delete().eq("story_id", storyId);
    if (cast.length) {
      const { error: castError } = await supabase
        .from("story_characters")
        .insert(cast.map((c) => ({ story_id: storyId, character_id: c.characterId, role: c.role })));
      if (castError) return { error: "A história foi salva, mas não foi possível salvar o elenco." };
    }
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/historias/${storyId}`);
  return { success: "História salva." };
}

export async function deleteStory(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const [{ data: story }, { data: assets }] = await Promise.all([
    supabase.from("stories").select("narration_path").eq("id", id).maybeSingle(),
    supabase.from("story_assets").select("path").eq("story_id", id),
  ]);
  const files = [...(assets ?? []).map((a) => a.path), ...(story?.narration_path ? [story.narration_path] : [])];
  if (files.length) await supabase.storage.from(MEDIA_BUCKET).remove(files);
  await supabase.from("stories").delete().eq("id", id);
  revalidatePath("/", "layout");
  redirect("/admin");
}

// --- Texto -------------------------------------------------------------------------

const textSchema = z.object({
  story_id: z.uuid(),
  body: z.string().max(400_000, "Texto grande demais."),
});

/**
 * Salva o texto completo (markdown mínimo de lib/story-text.ts). A amostra grátis e a contagem de palavras
 * são recalculadas pelo banco. Campos: story_id, body. Sucesso: "Texto salvo · N palavras · amostra: M palavras".
 * Texto mudou depois da narração? A narração antiga continua até o admin renarrar (renarrateStory).
 */
export async function saveStoryText(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = textSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira o texto." };
  const { story_id, body } = parsed.data;
  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("status").eq("id", story_id).maybeSingle();
  if (!story) return { error: "História não encontrada." };
  if (story.status === "published" && !body.trim()) return { error: "Uma história publicada não pode ficar sem texto." };

  const { error } = await supabase.from("story_contents").upsert({ story_id, body }, { onConflict: "story_id" });
  if (error) return { error: "Não foi possível salvar o texto." };
  revalidatePath("/", "layout");
  return { success: `Texto salvo · ${countWords(body)} palavras · amostra grátis: ${countWords(sampleCut(body).sample)} palavras.` };
}

// --- Agenda e grátis do mês --------------------------------------------------------

export type AdminResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const scheduleSchema = z.object({
  storyId: z.uuid(),
  /** datetime-local em horário de Brasília ("2027-01-10T19:00"); vazio/null = tirar a data. */
  publishAt: z.string().nullable().optional(),
  /** true = publicar (precisa de texto e data); false = voltar a rascunho; omitido = não muda. */
  publish: z.boolean().optional(),
});

/**
 * Agenda o lançamento: data e hora livres (horário de Brasília). A história aparece para as leitoras
 * quando está publicada e publish_at <= agora. Erros: "História não encontrada.", PUBLISH_NEEDS, data inválida.
 */
export async function scheduleStory(input: { storyId: string; publishAt?: string | null; publish?: boolean }): Promise<AdminResult<{ publishAt: string | null }>> {
  await requireAdmin();
  const parsed = scheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const { storyId, publishAt: raw, publish } = parsed.data;
  const publishAt = raw ? brtInputToIso(raw) : null;
  if (raw && !publishAt) return { ok: false, error: "Data de lançamento inválida." };

  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("status").eq("id", storyId).maybeSingle();
  if (!story) return { ok: false, error: "História não encontrada." };
  const status = publish === undefined ? story.status : publish ? "published" : "draft";
  if (status === "published" && !(await canPublish(supabase, storyId, publishAt))) return { ok: false, error: PUBLISH_NEEDS };

  const { error } = await supabase.from("stories").update({ publish_at: publishAt, status }).eq("id", storyId);
  if (error) return { ok: false, error: "Não foi possível agendar." };
  revalidatePath("/", "layout");
  return { ok: true, publishAt };
}

const freeMonthSchema = z.object({
  storyId: z.uuid(),
  /** datetime-local em Brasília. Omitidos = mês corrente (de agora até o dia 1º 00:00 do mês seguinte). */
  startsAt: z.string().optional(),
  endsAt: z.string().optional(),
  /** Alternativa: mês inteiro "AAAA-MM" (ex.: "2027-01"). */
  month: z.string().optional(),
});

/**
 * Marca a história como "grátis do mês" numa janela [início, fim). Padrão: mês corrente em Brasília, de agora
 * até o fim do mês (a janela nunca começa no passado; janelas já encerradas não conflitam). Mês futuro: dia 1º.
 * Só uma por vez: janela que cruza outra vigente/agendada é recusada com mensagem dizendo qual e como resolver.
 * A história precisa estar publicada.
 */
export async function setFreeMonth(input: { storyId: string; startsAt?: string; endsAt?: string; month?: string }): Promise<
  AdminResult<{ window: { id: string; startsAt: string; endsAt: string } }>
> {
  const viewer = await requireAdmin();
  const parsed = freeMonthSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const { storyId, startsAt: rawStart, endsAt: rawEnd, month } = parsed.data;

  const now = new Date();
  const base = month ? monthWindowFor(month) : monthWindow(now);
  if (!base) return { ok: false, error: "Mês inválido (use AAAA-MM)." };
  const requestedStart = rawStart ? brtInputToIso(rawStart) : base.startsAt;
  const endsAt = rawEnd ? brtInputToIso(rawEnd) : base.endsAt;
  if (!requestedStart || !endsAt) return { ok: false, error: "Data inválida." };
  if (new Date(endsAt) <= new Date(requestedStart)) return { ok: false, error: "O fim precisa ser depois do início." };
  if (new Date(endsAt) <= now) return { ok: false, error: "Essa janela já terminou." };
  // Nunca começa no passado: no mês corrente vai de agora até o fim do mês (ver clampFreeWindow).
  const { startsAt } = clampFreeWindow({ startsAt: requestedStart, endsAt }, now);

  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("status").eq("id", storyId).maybeSingle();
  if (!story) return { ok: false, error: "História não encontrada." };
  if (story.status !== "published") return { ok: false, error: "Publique a história antes de marcá-la como grátis do mês." };

  const { data, error } = await supabase
    .from("monthly_free_stories")
    .insert({ story_id: storyId, starts_at: startsAt, ends_at: endsAt, created_by: viewer.id })
    .select("id, starts_at, ends_at")
    .single();
  if (error) {
    if (error.code === "23P01") {
      // Só sobra conflito com janela vigente ou futura (a nova não começa no passado).
      const { data: clash } = await supabase
        .from("monthly_free_stories")
        .select("starts_at, ends_at, stories(title)")
        .lt("starts_at", endsAt)
        .gt("ends_at", startsAt)
        .order("starts_at")
        .limit(1)
        .maybeSingle();
      return { ok: false, error: freeMonthClashMessage(clash ? { title: clash.stories?.title ?? null, startsAt: clash.starts_at, endsAt: clash.ends_at } : null, now) };
    }
    return { ok: false, error: "Não foi possível marcar como grátis do mês." };
  }
  revalidatePath("/", "layout");
  return { ok: true, window: { id: data.id, startsAt: data.starts_at, endsAt: data.ends_at } };
}

/**
 * Desmarca uma janela de grátis do mês. Vigente: termina agora (o histórico fica). Futura: é apagada.
 * Já encerrada: erro. Quem estava lendo volta para a amostra, com o progresso preservado.
 */
export async function unsetFreeMonth(windowId: string): Promise<AdminResult<{ action: "ended" | "deleted" }>> {
  await requireAdmin();
  const id = z.uuid().safeParse(windowId);
  if (!id.success) return { ok: false, error: "Janela inválida." };
  const supabase = await createClient();
  const { data: row } = await supabase.from("monthly_free_stories").select("starts_at, ends_at").eq("id", id.data).maybeSingle();
  if (!row) return { ok: false, error: "Janela não encontrada." };
  const now = new Date();
  if (new Date(row.ends_at) <= now) return { ok: false, error: "Essa janela já terminou." };
  const action = new Date(row.starts_at) > now ? "deleted" : "ended";
  const { error } =
    action === "deleted"
      ? await supabase.from("monthly_free_stories").delete().eq("id", id.data)
      : await supabase.from("monthly_free_stories").update({ ends_at: now.toISOString() }).eq("id", id.data);
  if (error) return { ok: false, error: "Não foi possível desmarcar." };
  revalidatePath("/", "layout");
  return { ok: true, action };
}

const alwaysFreeSchema = z.object({ storyId: z.uuid(), on: z.boolean() });

/**
 * Liga/desliga "sempre grátis": a história fica aberta inteira (texto + áudio) para qualquer conta logada 18+,
 * sem prazo, assim que estiver lançada (rascunho/agendada continua invisível para leitoras). Pode ser marcada
 * antes de publicar. Desligar devolve as leitoras grátis à amostra, com o progresso preservado.
 * Sessão órfã/sem admin: requireAdmin redireciona (mesmo padrão das actions vizinhas).
 * Erros: "Dados inválidos.", "História não encontrada.", "Não foi possível salvar."
 */
export async function setAlwaysFree(storyId: string, on: boolean): Promise<AdminResult<{ alwaysFree: boolean }>> {
  await requireAdmin();
  const parsed = alwaysFreeSchema.safeParse({ storyId, on });
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("stories")
    .update({ always_free: parsed.data.on })
    .eq("id", parsed.data.storyId)
    .select("always_free")
    .maybeSingle();
  if (error) return { ok: false, error: "Não foi possível salvar." };
  if (!data) return { ok: false, error: "História não encontrada." };
  revalidatePath("/", "layout");
  return { ok: true, alwaysFree: data.always_free };
}

// --- Mídia da história -----------------------------------------------------------

const MEDIA_BUCKET = "story-media";
const AUDIO_TYPES = ["audio/mpeg", "audio/mp4", "audio/aac", "audio/ogg", "audio/wav", "audio/webm"];
const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];

function extension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}

/**
 * Envia mídia da história. Campos: story_id, purpose (image|audio|ambient|narration), caption, file.
 * image/audio: devolve o marcador para colar no texto ({{asset:<id>}}). ambient: um por história (substitui).
 * narration: troca a narração única (o arquivo antigo é apagado). Duração: lida do arquivo se for MP3.
 */
export async function uploadStoryAsset(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const purpose = z.enum(["image", "audio", "ambient", "narration"]).parse(formData.get("purpose"));
  const caption = String(formData.get("caption") ?? "").trim().slice(0, 200) || null;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo." };

  const allowed = purpose === "image" ? IMAGE_TYPES : AUDIO_TYPES;
  if (!allowed.includes(file.type)) return { error: `Formato não aceito (${file.type || "desconhecido"}).` };

  const supabase = await createClient();
  const media = supabase.storage.from(MEDIA_BUCKET);
  const path = `${storyId}/${randomUUID()}.${extension(file)}`;
  const { error: upErr } = await media.upload(path, file, { contentType: file.type });
  if (upErr) return { error: "Falha no upload." };

  if (purpose === "narration") {
    const seconds = file.type === "audio/mpeg" ? Math.round(mp3DurationSeconds(new Uint8Array(await file.arrayBuffer()))) : null;
    const { data: old } = await supabase.from("stories").select("narration_path").eq("id", storyId).single();
    await supabase.from("stories").update({ narration_path: path, narration_seconds: seconds }).eq("id", storyId);
    if (old?.narration_path) await media.remove([old.narration_path]);
    revalidatePath("/", "layout");
    return { success: "Narração enviada." };
  }

  if (purpose === "ambient") {
    const { data: olds } = await supabase.from("story_assets").select("id, path").eq("story_id", storyId).eq("kind", "ambient");
    if (olds?.length) {
      await media.remove(olds.map((o) => o.path));
      await supabase.from("story_assets").delete().in("id", olds.map((o) => o.id));
    }
  }

  const { data: asset, error } = await supabase
    .from("story_assets")
    .insert({ story_id: storyId, kind: purpose, path, caption: purpose === "ambient" ? (caption ?? "Som ambiente") : caption })
    .select("id")
    .single();
  if (error) return { error: "Falha ao registrar o arquivo." };
  revalidatePath("/", "layout");
  if (purpose === "ambient") return { success: "Som ambiente enviado. Toca junto com a leitura/narração." };
  return { success: `Enviado. Cole no texto: {{asset:${asset.id}}}` };
}

export async function deleteStoryAsset(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("asset_id"));
  const supabase = await createClient();
  const { data: asset } = await supabase.from("story_assets").select("path").eq("id", id).single();
  if (asset) await supabase.storage.from(MEDIA_BUCKET).remove([asset.path]);
  await supabase.from("story_assets").delete().eq("id", id);
  revalidatePath("/", "layout");
}

export async function removeNarration(formData: FormData) {
  await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const supabase = await createClient();
  const { data: story } = await supabase.from("stories").select("narration_path").eq("id", storyId).single();
  if (story?.narration_path) await supabase.storage.from(MEDIA_BUCKET).remove([story.narration_path]);
  await supabase.from("stories").update({ narration_path: null, narration_seconds: null }).eq("id", storyId);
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
  if (!story) return { error: "História não encontrada." };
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
