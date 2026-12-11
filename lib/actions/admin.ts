"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, asc, eq, gt, inArray, lt, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { pgErrorCode, withViewer, type Tx } from "@/lib/db/client";
import { monthly_free_stories, stories, story_assets, story_categories, story_characters, story_contents, story_tags, tags as tagsTable } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import { DEFAULT_ERA, ERAS } from "@/lib/eras";
import { brtInputToIso } from "@/lib/datetime";
import { clampFreeWindow, freeMonthClashMessage, monthWindow, monthWindowFor } from "@/lib/schedule";
import { countWords, sampleCut } from "@/lib/story-text";
import { planStatusChange, type BulkSkip } from "@/lib/story-status";
import { mp3DurationSeconds } from "@/lib/mp3";
import { buildCoverPrompt, coverNegativePrompt } from "@/lib/venice/cover-prompt";
import { isCoverStyleChoice, normalizeCoverStyle, resolveCoverStyle, type CoverStyle, type CoverStyleChoice } from "@/lib/ai/cover-style";
import { MENAGE_TAG } from "@/lib/ai/menage";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { generateImageVariants } from "@/lib/ai/scene-image";
import type { FormState } from "@/lib/actions/auth";

// Todas as escritas rodam como a admin logada (`withViewer`): o RLS só deixa passar admin.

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
  /** Assinatura do conto anônimo (só em stories.format = 'anonymous'): nome fictício e cidade. Vazio = limpar. */
  signature_name: z.string().trim().max(60, "Assinatura (nome): no máximo 60 caracteres.").optional(),
  signature_city: z.string().trim().max(60, "Assinatura (cidade): no máximo 60 caracteres.").optional(),
  /** Época do cenário (lib/eras.ts). Vazio = "contemporary". Ausente (formulário antigo) = não mexe. */
  era: z.union([z.literal(""), z.enum(ERAS, { error: "Época inválida." })]).optional(),
  /** Público-alvo: "30" | "40" | "50"; vazio = todos os adultos (nulo). Ausente = não mexe. */
  audience_min_age: z.union([z.literal(""), z.enum(["30", "40", "50"], { error: "Público-alvo inválido (30, 40 ou 50)." })]).optional(),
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
async function canPublish(tx: Tx, storyId: string | null, publishAt: string | null) {
  if (!publishAt || !storyId) return false;
  const [data] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
  return Boolean(data?.body?.trim());
}

/**
 * Cria/atualiza a história (metadados). Campos: id, title, slug, tagline, synopsis, cover_brief, cover_alt,
 * status (draft|published), featured ("on"), publish_at (datetime-local BRT), target_minutes, `tags` repetido
 * (ids), `categories` repetido (ids de categorias; `categories_edited` sem `categories` = limpar as categorias; sem
 * nenhum dos dois, as categorias atuais ficam como estão) e `cast` repetido ("<characterId>:<protagonist|supporting>";
 * `cast_edited` sem `cast` = limpar elenco).
 * `signature_name` e `signature_city` (opcionais, trim, até 60 caracteres, vazio = limpar): assinatura do conto anônimo
 * ("Sidney - Nova York"); só mexe nelas se o formulário mandou algum dos dois campos, e só em história com
 * format = 'anonymous' (em outra, valor preenchido dá erro "Só o conto anônimo tem assinatura.").
 * `era` (um de lib/eras.ts: contemporary | twentieth | nineteenth | eighteenth | renaissance | medieval | ancient; vazio =
 * contemporary) e `audience_min_age` ("30" | "40" | "50"; vazio = todos os adultos): só mexem se o formulário mandou o campo.
 * Valor fora da lista = erro ("Época inválida." / "Público-alvo inválido (30, 40 ou 50).").
 * Publicar exige texto e publish_at. O texto é salvo por saveStoryText.
 */
export async function saveStory(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => k !== "tags" && k !== "cast" && k !== "categories"));
  const parsed = storySchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, featured, publish_at, target_minutes, signature_name, signature_city, era, audience_min_age, ...fields } = parsed.data;
  const tags = formData.getAll("tags").map(String);
  // Elenco: campo `cast` repetido, cada um "<characterId>:<protagonist|supporting>". Sem nenhum `cast` nem
  // `cast_edited`, o elenco atual fica como está (formulários antigos não apagam vínculos).
  // Categorias: campo `categories` repetido (ids). Como o elenco, só mexe nos vínculos se o formulário mandou
  // `categories` ou `categories_edited` (formulários antigos não apagam categorias).
  const categoriesParsed = z.array(z.uuid("Categoria inválida.")).max(10, "No máximo 10 categorias por história.").safeParse([...new Set(formData.getAll("categories").map(String).filter(Boolean))]);
  if (!categoriesParsed.success) return { error: categoriesParsed.error.issues[0]?.message ?? "Categorias inválidas." };
  const touchCategories = formData.has("categories") || formData.has("categories_edited");
  const categoryIds = categoriesParsed.data;
  const castParsed = z.array(castEntrySchema).max(12, "Elenco com no máximo 12 personagens.").safeParse(formData.getAll("cast").map(String));
  if (!castParsed.success) return { error: castParsed.error.issues[0]?.message ?? "Elenco inválido." };
  const touchCast = formData.has("cast") || formData.has("cast_edited");
  const cast = [...new Map(castParsed.data.map((c) => [c.characterId, c])).values()];

  const publishAt = brtInputToIso(publish_at);
  if (fields.status === "published" && !(await withViewer(viewer.id, (tx) => canPublish(tx, id || null, publishAt)))) return { error: PUBLISH_NEEDS };

  const row = {
    ...fields,
    tagline: fields.tagline || null,
    synopsis: fields.synopsis ?? "",
    cover_brief: fields.cover_brief || null,
    cover_alt: fields.cover_alt || null,
    featured: featured === "on",
    publish_at: publishAt,
    target_minutes: typeof target_minutes === "number" ? target_minutes : null,
    // Época e público-alvo: só mexe se o formulário mandou o campo (vazio = padrão/nulo).
    ...(era !== undefined ? { era: era === "" ? DEFAULT_ERA : era } : {}),
    ...(audience_min_age !== undefined ? { audience_min_age: audience_min_age === "" ? null : Number(audience_min_age) } : {}),
  };

  // Assinatura do conto anônimo: só quando o formulário mandou os campos e a história é anônima.
  const touchSignature = formData.has("signature_name") || formData.has("signature_city");
  let signature: { signature_name: string | null; signature_city: string | null } | null = null;
  if (touchSignature && id) {
    const [current] = await withViewer(viewer.id, (tx) => tx.select({ format: stories.format }).from(stories).where(eq(stories.id, id)).limit(1));
    if (current?.format === "anonymous") {
      signature = { signature_name: signature_name || null, signature_city: signature_city || null };
    } else if (signature_name || signature_city) {
      return { error: "Só o conto anônimo tem assinatura." };
    }
  }

  let storyId: string;
  try {
    storyId = await withViewer(viewer.id, async (tx) => {
      const [saved] = id
        ? await tx.update(stories).set({ ...row, ...(signature ?? {}) }).where(eq(stories.id, id)).returning({ id: stories.id })
        : await tx.insert(stories).values(row).returning({ id: stories.id });
      // Atualizar uma história que não existe (ou que o RLS esconde) não é "salvo": mesmo erro de antes.
      if (!saved) throw new Error("história não encontrada");
      await tx.insert(story_contents).values({ story_id: saved.id }).onConflictDoNothing({ target: story_contents.story_id });
      return saved.id;
    });
  } catch (e) {
    return { error: pgErrorCode(e) === "23505" ? "Já existe uma história com esse slug." : "Não foi possível salvar." };
  }

  try {
    await withViewer(viewer.id, async (tx) => {
      await tx.delete(story_tags).where(eq(story_tags.story_id, storyId));
      if (tags.length) await tx.insert(story_tags).values(tags.map((tag_id) => ({ story_id: storyId, tag_id })));
    });
  } catch {
    return { error: "A história foi salva, mas não foi possível salvar as tags." };
  }

  if (touchCategories) {
    try {
      await withViewer(viewer.id, async (tx) => {
        await tx.delete(story_categories).where(eq(story_categories.story_id, storyId));
        if (categoryIds.length) await tx.insert(story_categories).values(categoryIds.map((category_id) => ({ story_id: storyId, category_id })));
      });
    } catch (e) {
      return { error: pgErrorCode(e) === "23503" ? "A história foi salva, mas alguma categoria escolhida não existe mais." : "A história foi salva, mas não foi possível salvar as categorias." };
    }
  }

  if (touchCast) {
    try {
      await withViewer(viewer.id, async (tx) => {
        await tx.delete(story_characters).where(eq(story_characters.story_id, storyId));
        if (cast.length) await tx.insert(story_characters).values(cast.map((c) => ({ story_id: storyId, character_id: c.characterId, role: c.role })));
      });
    } catch {
      return { error: "A história foi salva, mas não foi possível salvar o elenco." };
    }
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/historias/${storyId}`);
  return { success: "História salva." };
}

export async function deleteStory(formData: FormData) {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const { story, assets } = await withViewer(viewer.id, async (tx) => {
    const [story] = await tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, id)).limit(1);
    const assets = await tx.select({ path: story_assets.path }).from(story_assets).where(eq(story_assets.story_id, id));
    return { story, assets };
  });
  const files = [...assets.map((a) => a.path), ...(story?.narration_path ? [story.narration_path] : [])];
  if (files.length) await storage(MEDIA_BUCKET).remove(files);
  await withViewer(viewer.id, (tx) => tx.delete(stories).where(eq(stories.id, id)));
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
  const viewer = await requireAdmin();
  const parsed = textSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira o texto." };
  const { story_id, body } = parsed.data;
  const [story] = await withViewer(viewer.id, (tx) => tx.select({ status: stories.status }).from(stories).where(eq(stories.id, story_id)).limit(1));
  if (!story) return { error: "História não encontrada." };
  if (story.status === "published" && !body.trim()) return { error: "Uma história publicada não pode ficar sem texto." };

  try {
    await withViewer(viewer.id, (tx) =>
      tx.insert(story_contents).values({ story_id, body }).onConflictDoUpdate({ target: story_contents.story_id, set: { body } }),
    );
  } catch {
    return { error: "Não foi possível salvar o texto." };
  }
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
  const viewer = await requireAdmin();
  const parsed = scheduleSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const { storyId, publishAt: raw, publish } = parsed.data;
  const publishAt = raw ? brtInputToIso(raw) : null;
  if (raw && !publishAt) return { ok: false, error: "Data de lançamento inválida." };

  const [story] = await withViewer(viewer.id, (tx) => tx.select({ status: stories.status }).from(stories).where(eq(stories.id, storyId)).limit(1));
  if (!story) return { ok: false, error: "História não encontrada." };
  const status = publish === undefined ? story.status : publish ? "published" : "draft";
  if (status === "published" && !(await withViewer(viewer.id, (tx) => canPublish(tx, storyId, publishAt)))) return { ok: false, error: PUBLISH_NEEDS };

  try {
    await withViewer(viewer.id, (tx) => tx.update(stories).set({ publish_at: publishAt, status }).where(eq(stories.id, storyId)));
  } catch {
    return { ok: false, error: "Não foi possível agendar." };
  }
  revalidatePath("/", "layout");
  return { ok: true, publishAt };
}

const bulkStatusSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(200),
  status: z.enum(["published", "draft"]),
});

/**
 * Muda o status de várias histórias de uma vez (transação única, só admin). `ids`: 1 a 200 uuids; `status`:
 * "published" | "draft". Publicar exige texto salvo; com publish_at a data é mantida (agendada futura continua só
 * visível quando publish_at <= agora) e sem publish_at ele vira agora (publicação imediata, só no lote).
 * Voltar a rascunho mantém publish_at. Quem já está no status pedido, não tem texto ou não existe fica em `skipped` (com motivo) e não derruba o lote.
 * Retorno: { ok, changed, skipped: {id,title,reason}[], error? }.
 */
export async function setStoriesStatus(input: {
  ids: string[];
  status: "published" | "draft";
}): Promise<{ ok: boolean; changed: number; skipped: BulkSkip[]; error?: string }> {
  const viewer = await requireAdmin();
  const parsed = bulkStatusSchema.safeParse(input);
  if (!parsed.success) return { ok: false, changed: 0, skipped: [], error: "Seleção inválida: escolha de 1 a 200 histórias." };
  const ids = [...new Set(parsed.data.ids)];
  const { status } = parsed.data;
  try {
    const result = await withViewer(viewer.id, async (tx) => {
      const found = await tx
        .select({ id: stories.id, title: stories.title, status: stories.status, publish_at: stories.publish_at, body: story_contents.body })
        .from(stories)
        .leftJoin(story_contents, eq(story_contents.story_id, stories.id))
        .where(inArray(stories.id, ids));
      const plan = planStatusChange(ids, found.map((r) => ({ ...r, publish_at: r.publish_at ? String(r.publish_at) : null })), status);
      const keepDate = plan.changeIds.filter((id) => !plan.setNowIds.includes(id));
      if (keepDate.length) await tx.update(stories).set({ status }).where(inArray(stories.id, keepDate));
      // Publicação em lote sem data de lançamento: imediata.
      if (plan.setNowIds.length) await tx.update(stories).set({ status, publish_at: new Date().toISOString() }).where(inArray(stories.id, plan.setNowIds));
      return plan;
    });
    if (result.changeIds.length) revalidatePath("/", "layout");
    return { ok: true, changed: result.changeIds.length, skipped: result.skipped };
  } catch {
    return { ok: false, changed: 0, skipped: [], error: "Não foi possível mudar o status. Nada foi alterado." };
  }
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

  const [story] = await withViewer(viewer.id, (tx) => tx.select({ status: stories.status }).from(stories).where(eq(stories.id, storyId)).limit(1));
  if (!story) return { ok: false, error: "História não encontrada." };
  if (story.status !== "published") return { ok: false, error: "Publique a história antes de marcá-la como grátis do mês." };

  let data: { id: string; starts_at: string; ends_at: string };
  try {
    [data] = await withViewer(viewer.id, (tx) =>
      tx
        .insert(monthly_free_stories)
        .values({ story_id: storyId, starts_at: startsAt, ends_at: endsAt, created_by: viewer.id })
        .returning({ id: monthly_free_stories.id, starts_at: monthly_free_stories.starts_at, ends_at: monthly_free_stories.ends_at }),
    );
  } catch (e) {
    if (pgErrorCode(e) === "23P01") {
      // Só sobra conflito com janela vigente ou futura (a nova não começa no passado). Outra transação: a anterior abortou.
      const [clash] = await withViewer(viewer.id, (tx) =>
        tx
          .select({ starts_at: monthly_free_stories.starts_at, ends_at: monthly_free_stories.ends_at, title: stories.title })
          .from(monthly_free_stories)
          .leftJoin(stories, eq(stories.id, monthly_free_stories.story_id))
          .where(and(lt(monthly_free_stories.starts_at, endsAt), gt(monthly_free_stories.ends_at, startsAt)))
          .orderBy(asc(monthly_free_stories.starts_at))
          .limit(1),
      );
      return { ok: false, error: freeMonthClashMessage(clash ? { title: clash.title ?? null, startsAt: clash.starts_at, endsAt: clash.ends_at } : null, now) };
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
  const viewer = await requireAdmin();
  const id = z.uuid().safeParse(windowId);
  if (!id.success) return { ok: false, error: "Janela inválida." };
  const [row] = await withViewer(viewer.id, (tx) =>
    tx.select({ starts_at: monthly_free_stories.starts_at, ends_at: monthly_free_stories.ends_at }).from(monthly_free_stories).where(eq(monthly_free_stories.id, id.data)).limit(1),
  );
  if (!row) return { ok: false, error: "Janela não encontrada." };
  const now = new Date();
  if (new Date(row.ends_at) <= now) return { ok: false, error: "Essa janela já terminou." };
  const action = new Date(row.starts_at) > now ? "deleted" : "ended";
  try {
    await withViewer(viewer.id, (tx) =>
      action === "deleted"
        ? tx.delete(monthly_free_stories).where(eq(monthly_free_stories.id, id.data))
        : tx.update(monthly_free_stories).set({ ends_at: sql`now()` }).where(eq(monthly_free_stories.id, id.data)),
    );
  } catch {
    return { ok: false, error: "Não foi possível desmarcar." };
  }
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
  const viewer = await requireAdmin();
  const parsed = alwaysFreeSchema.safeParse({ storyId, on });
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  let data: { always_free: boolean } | undefined;
  try {
    [data] = await withViewer(viewer.id, (tx) =>
      tx.update(stories).set({ always_free: parsed.data.on }).where(eq(stories.id, parsed.data.storyId)).returning({ always_free: stories.always_free }),
    );
  } catch {
    return { ok: false, error: "Não foi possível salvar." };
  }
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
 * O arquivo sobe primeiro; a linha no banco só é gravada depois (e, se o registro falhar, o arquivo é removido).
 */
export async function uploadStoryAsset(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const purpose = z.enum(["image", "audio", "ambient", "narration"]).parse(formData.get("purpose"));
  const caption = String(formData.get("caption") ?? "").trim().slice(0, 200) || null;
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha um arquivo." };

  const allowed = purpose === "image" ? IMAGE_TYPES : AUDIO_TYPES;
  if (!allowed.includes(file.type)) return { error: `Formato não aceito (${file.type || "desconhecido"}).` };

  const media = storage(MEDIA_BUCKET);
  const path = `${storyId}/${randomUUID()}.${extension(file)}`;
  const { error: upErr } = await media.upload(path, file, { contentType: file.type });
  if (upErr) return { error: "Falha no upload." };

  if (purpose === "narration") {
    const seconds = file.type === "audio/mpeg" ? Math.round(mp3DurationSeconds(new Uint8Array(await file.arrayBuffer()))) : null;
    const [old] = await withViewer(viewer.id, async (tx) => {
      const found = await tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, storyId)).limit(1);
      await tx.update(stories).set({ narration_path: path, narration_seconds: seconds }).where(eq(stories.id, storyId));
      return found;
    });
    if (old?.narration_path) await media.remove([old.narration_path]);
    revalidatePath("/", "layout");
    return { success: "Narração enviada." };
  }

  if (purpose === "ambient") {
    // Ambiente manual = faixa única: sai o anterior E o ambiente por trecho (plano e faixas), para não misturar.
    const olds = await withViewer(viewer.id, (tx) =>
      tx
        .select({ id: story_assets.id, path: story_assets.path })
        .from(story_assets)
        .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["ambient", "ambient_scene"]))),
    );
    if (olds.length) {
      await media.remove(olds.map((o) => o.path));
      await withViewer(viewer.id, async (tx) => {
        await tx.update(story_contents).set({ ambient_plan: null }).where(eq(story_contents.story_id, storyId));
        await tx.delete(story_assets).where(inArray(story_assets.id, olds.map((o) => o.id)));
      });
    }
  }

  let asset: { id: string } | undefined;
  try {
    [asset] = await withViewer(viewer.id, (tx) =>
      tx
        .insert(story_assets)
        .values({ story_id: storyId, kind: purpose, path, caption: purpose === "ambient" ? (caption ?? "Som ambiente") : caption })
        .returning({ id: story_assets.id }),
    );
  } catch {
    asset = undefined;
  }
  if (!asset) {
    await media.remove([path]);
    return { error: "Falha ao registrar o arquivo." };
  }
  revalidatePath("/", "layout");
  if (purpose === "ambient") return { success: "Som ambiente enviado. Toca junto com a leitura/narração." };
  return { success: `Enviado. Cole no texto: {{asset:${asset.id}}}` };
}

export async function deleteStoryAsset(formData: FormData) {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(formData.get("asset_id"));
  const [asset] = await withViewer(viewer.id, (tx) => tx.select({ path: story_assets.path }).from(story_assets).where(eq(story_assets.id, id)).limit(1));
  if (asset) await storage(MEDIA_BUCKET).remove([asset.path]);
  await withViewer(viewer.id, (tx) => tx.delete(story_assets).where(eq(story_assets.id, id)));
  revalidatePath("/", "layout");
}

export async function removeNarration(formData: FormData) {
  const viewer = await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const [story] = await withViewer(viewer.id, (tx) => tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, storyId)).limit(1));
  if (story?.narration_path) await storage(MEDIA_BUCKET).remove([story.narration_path]);
  await withViewer(viewer.id, (tx) => tx.update(stories).set({ narration_path: null, narration_seconds: null }).where(eq(stories.id, storyId)));
  revalidatePath("/", "layout");
}

// --- Capas -------------------------------------------------------------------------

async function storeCover(viewerId: string, storyId: string, data: Blob, ext: string, contentType: string) {
  const covers = storage("covers");
  const path = `${storyId}/${Date.now()}.${ext}`;
  const { error } = await covers.upload(path, data, { contentType, upsert: false });
  if (error) return { error: "Falha ao salvar a capa." };

  const [old] = await withViewer(viewerId, async (tx) => {
    const found = await tx.select({ cover_path: stories.cover_path }).from(stories).where(eq(stories.id, storyId)).limit(1);
    await tx.update(stories).set({ cover_path: path }).where(eq(stories.id, storyId));
    return found;
  });
  if (old?.cover_path) await covers.remove([old.cover_path]);
  revalidatePath("/", "layout");
  return { success: "Capa atualizada." };
}

export async function uploadCover(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const storyId = z.uuid().parse(formData.get("story_id"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha uma imagem." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "Use PNG, JPG ou WEBP." };
  return storeCover(viewer.id, storyId, file, extension(file), file.type);
}

export type GeneratedCovers = { images: string[]; prompt: string; /** Estilo concreto usado ("sensual" | "romantic"): devolva-o a saveGeneratedCover. */ coverStyle: CoverStyle } | { error: string };

/**
 * Gera 2 opções de capa (3:4) a partir do briefing. `coverStyle` opcional: "auto" (padrão: mantém o estilo gravado da história;
 * sem ele, decide como a geração) | "sensual" (sugestiva, nunca explícita) | "romantic". O briefing é sanitizado (nenhum termo
 * explícito vai ao prompt de imagem). Para um fluxo com custo confirmado e troca direta, use `regenerateStoryCover`.
 */
export async function generateCovers(storyId: string, brief: string, coverStyle: CoverStyleChoice = "auto"): Promise<GeneratedCovers> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY para gerar capas." };
  const id = z.uuid().parse(storyId);
  const sceneBrief = z.string().trim().min(10, "Descreva a cena com mais detalhes.").max(1500).safeParse(brief);
  if (!sceneBrief.success) return { error: sceneBrief.error.issues[0].message };

  const loaded = await withViewer(viewer.id, async (tx) => {
    const [story] = await tx.select({ title: stories.title, art: stories.art_direction, era: stories.era, style: stories.cover_style }).from(stories).where(eq(stories.id, id)).limit(1);
    if (!story) return null;
    await tx.update(stories).set({ cover_brief: sceneBrief.data }).where(eq(stories.id, id));
    const tagNames = await tx
      .select({ name: tagsTable.name, slug: tagsTable.slug, kind: tagsTable.kind })
      .from(story_tags)
      .innerJoin(tagsTable, eq(tagsTable.id, story_tags.tag_id))
      .where(eq(story_tags.story_id, id));
    return { story, tags: tagNames.map((t) => t.name), intensity: tagNames.find((t) => t.kind === "intensity")?.slug, menage: tagNames.some((t) => t.slug === MENAGE_TAG) };
  });
  if (!loaded) return { error: "História não encontrada." };
  const { story, tags } = loaded;
  if (!isCoverStyleChoice(coverStyle)) return { error: "Estilo de capa inválido." };
  const style = coverStyle === "auto" && story.style ? normalizeCoverStyle(story.style) : resolveCoverStyle(coverStyle, id, loaded.intensity);

  const prompt = buildCoverPrompt({ title: story.title, brief: sceneBrief.data, tags, palette: story.art, era: story.era, style, intensity: loaded.intensity, menage: loaded.menage });
  try {
    // 2 opções de capa 3:4 no Seedream (o mesmo da cena); cada uma cai no Qwen Image 3 Pro se o Seedream borrar/bloquear/falhar.
    const { images } = await generateImageVariants(prompt, { aspect: "3:4", variants: 2, model: veniceModels.image(), negative: coverNegativePrompt(style) });
    if (!images.length) return { error: "A Venice não devolveu imagens. Tente de novo." };
    return { images: images.map((img) => `data:${img.mime};base64,${img.base64}`), prompt, coverStyle: style };
  } catch (e) {
    return { error: publicErrorMessage(e, "Falha ao gerar capa.") };
  }
}

/** Salva a capa escolhida entre as de `generateCovers`; `coverStyle` ("sensual" | "romantic", o devolvido por generateCovers) fica em stories.cover_style. */
export async function saveGeneratedCover(storyId: string, dataUrl: string, coverStyle?: CoverStyle): Promise<FormState> {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(storyId);
  const match = dataUrl.match(/^data:(image\/(webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { error: "Imagem inválida." };
  const bytes = Buffer.from(match[3], "base64");
  if (bytes.byteLength > 10 * 1024 * 1024) return { error: "Imagem grande demais." };
  const saved = await storeCover(viewer.id, id, new Blob([bytes], { type: match[1] }), match[2] === "jpeg" ? "jpg" : match[2], match[1]);
  if (coverStyle && "success" in saved) {
    await withViewer(viewer.id, (tx) => tx.update(stories).set({ cover_style: normalizeCoverStyle(coverStyle) }).where(eq(stories.id, id)));
  }
  return saved;
}

// --- Tags --------------------------------------------------------------------------

const tagSchema = z.object({
  name: z.string().trim().min(1).max(40),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug inválido."),
  kind: z.enum(["representation", "style", "intensity"]),
  sort_order: z.coerce.number().int().default(0),
});

export async function createTag(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  const parsed = tagSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  try {
    await withViewer(viewer.id, (tx) => tx.insert(tagsTable).values(parsed.data));
  } catch (e) {
    return { error: pgErrorCode(e) === "23505" ? "Slug já existe." : "Não foi possível criar." };
  }
  revalidatePath("/", "layout");
  return { success: "Tag criada." };
}

export async function deleteTag(formData: FormData) {
  const viewer = await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  await withViewer(viewer.id, (tx) => tx.delete(tagsTable).where(eq(tagsTable.id, id)));
  revalidatePath("/", "layout");
}
