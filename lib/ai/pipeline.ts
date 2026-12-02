import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/database.types";
import {
  chat,
  completeAudio,
  generateImages,
  parseJsonLoose,
  queueAudio,
  retrieveAudio,
  speech,
  TTS_MAX_CHARS,
  veniceModels,
} from "@/lib/venice/client";
import { buildCoverPrompt } from "@/lib/venice/cover-prompt";
import { concatMp3 } from "@/lib/mp3";
import { countWords, insertAssetMarker, plainTextForNarration, splitForTts } from "@/lib/story-text";
import {
  bibleSchema,
  biblePrompt,
  chapterPrompt,
  chapterSchema,
  sceneImagePrompt,
  type Bible,
  type ChapterDraft,
  type GenerationSettings,
} from "@/lib/ai/prompts";

// Pipeline de geração: cada passo é curto e idempotente o bastante para ser chamado
// de novo. Quem dirige é a página do admin (um passo por chamada), o que funciona
// em hospedagem serverless sem fila própria. Fechou a aba? Ao voltar, continua.

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Step = Database["public"]["Tables"]["generation_steps"]["Row"];
type Job = Database["public"]["Tables"]["generation_jobs"]["Row"];

export type StepOutcome = { state: "advanced" | "waiting" | "done" | "failed" | "stopped"; message?: string };

function slugify(text: string) {
  return (
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "novelinha"
  );
}

export async function createGenerationJob(input: { theme: string; context: string; settings: GenerationSettings; userId: string }) {
  const supabase = await createClient();
  const { settings } = input;

  const { data: story, error: storyError } = await supabase
    .from("stories")
    .insert({
      slug: `rascunho-${randomUUID().slice(0, 8)}`,
      title: "Gerando novelinha…",
      tier: settings.tier,
      status: "draft",
      total_chapters: settings.chapters,
    })
    .select("id")
    .single();
  if (storyError) throw storyError;

  const { data: job, error: jobError } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: story.id,
      created_by: input.userId,
      theme: input.theme,
      context_prompt: input.context,
      settings: {
        ...settings,
        textModel: settings.textModel || veniceModels.text(),
        models: { text: settings.textModel || veniceModels.text(), image: veniceModels.image(), tts: veniceModels.tts(), voice: veniceModels.ttsVoice(), sfx: veniceModels.sfx() },
      },
    })
    .select("id")
    .single();
  if (jobError) throw jobError;

  // Ordem: bíblia → capa → para cada capítulo: texto → imagem → narração → ambiente.
  const steps: { kind: Step["kind"]; chapter_number: number | null }[] = [
    { kind: "bible", chapter_number: null },
    { kind: "cover", chapter_number: null },
  ];
  for (let n = 1; n <= settings.chapters; n++) {
    steps.push({ kind: "chapter_text", chapter_number: n });
    if (settings.images) steps.push({ kind: "chapter_image", chapter_number: n });
    if (settings.narration) steps.push({ kind: "narration", chapter_number: n });
    if (settings.ambient) steps.push({ kind: "ambient", chapter_number: n });
  }
  const { error: stepsError } = await supabase
    .from("generation_steps")
    .insert(steps.map((s, i) => ({ ...s, job_id: job.id, position: i })));
  if (stepsError) throw stepsError;

  return { jobId: job.id, storyId: story.id };
}

/** Executa o próximo passo pendente (ou consulta um passo em espera). */
export async function runNextStep(jobId: string): Promise<StepOutcome> {
  const supabase = await createClient();
  const { data: job } = await supabase.from("generation_jobs").select("*").eq("id", jobId).single();
  if (!job) return { state: "failed", message: "Geração não encontrada." };
  if (job.status !== "running") return { state: "stopped" };

  const { data: open } = await supabase
    .from("generation_steps")
    .select("*")
    .eq("job_id", jobId)
    .in("status", ["pending", "waiting", "running", "failed"])
    .order("position");

  if (!open?.length) {
    await supabase.from("generation_jobs").update({ status: "done" }).eq("id", jobId);
    return { state: "done" };
  }
  const failed = open.find((s) => s.status === "failed");
  if (failed) {
    await supabase.from("generation_jobs").update({ status: "failed", error: failed.error }).eq("id", jobId);
    return { state: "failed", message: failed.error ?? undefined };
  }

  // Passos em fila na Venice (som ambiente) não seguram os demais: seguimos com o
  // próximo pendente e só consultamos a fila quando não há outro trabalho.
  // "running" recente = outra aba está executando (há menos de 5 min).
  const stale = (s: Step) => s.status === "running" && (!s.started_at || Date.now() - new Date(s.started_at).getTime() > 5 * 60_000);
  const step = open.find((s) => s.status === "pending" || stale(s)) ?? open.find((s) => s.status === "waiting");
  if (!step) return { state: "waiting" };

  if (step.status !== "waiting") {
    const { data: claimed } = await supabase
      .from("generation_steps")
      .update({ status: "running", started_at: new Date().toISOString(), attempts: step.attempts + 1, error: null })
      .eq("id", step.id)
      .eq("status", step.status)
      .select("id")
      .maybeSingle();
    if (!claimed) return { state: "waiting" };
  }

  try {
    const outcome = await executeStep(supabase, job, step);
    if (outcome === "waiting") return { state: "waiting" };
    await supabase
      .from("generation_steps")
      .update({ status: "done", finished_at: new Date().toISOString(), result: outcome.result as Json })
      .eq("id", step.id);
    if (outcome.costUsd) {
      await supabase.from("generation_jobs").update({ cost_usd: Number(job.cost_usd) + outcome.costUsd }).eq("id", job.id);
    }
    return { state: "advanced" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erro inesperado.";
    await supabase.from("generation_steps").update({ status: "failed", error: message, finished_at: new Date().toISOString() }).eq("id", step.id);
    await supabase.from("generation_jobs").update({ status: "failed", error: message }).eq("id", job.id);
    return { state: "failed", message };
  }
}

type Executed = { result: unknown; costUsd?: number } | "waiting";

async function executeStep(supabase: Supabase, job: Job, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  const storyId = job.story_id;
  if (!storyId) throw new Error("A novelinha deste rascunho foi excluída.");
  const bible = job.bible as unknown as Bible | null;

  switch (step.kind) {
    case "bible":
      return runBible(supabase, job, settings, storyId);
    case "cover":
      return runCover(supabase, requireBible(bible), storyId);
    case "chapter_text":
      return runChapterText(supabase, job, requireBible(bible), settings, storyId, step.chapter_number!);
    case "chapter_image":
      return runChapterImage(supabase, job, requireBible(bible), storyId, step.chapter_number!);
    case "narration":
      return runNarration(supabase, storyId, step.chapter_number!);
    case "ambient":
      return runAmbient(supabase, job, storyId, step);
  }
}

function requireBible(bible: Bible | null): Bible {
  if (!bible) throw new Error("A bíblia da história ainda não foi gerada.");
  return bible;
}

async function chapterId(supabase: Supabase, storyId: string, number: number) {
  const { data } = await supabase.from("chapters").select("id").eq("story_id", storyId).eq("number", number).single();
  if (!data) throw new Error(`Capítulo ${number} não encontrado.`);
  return data.id;
}

async function stepResult<T>(supabase: Supabase, jobId: string, kind: Step["kind"], number: number): Promise<T | null> {
  const { data } = await supabase
    .from("generation_steps")
    .select("result")
    .eq("job_id", jobId)
    .eq("kind", kind)
    .eq("chapter_number", number)
    .eq("status", "done")
    .maybeSingle();
  return (data?.result as T | null) ?? null;
}

// --- Passos -------------------------------------------------------------------------

async function runBible(supabase: Supabase, job: Job, settings: GenerationSettings, storyId: string): Promise<Executed> {
  const { data: tags } = await supabase.from("tags").select("id, slug, kind");
  const slugs = (tags ?? []).map((t) => t.slug);

  const { content, costUsd } = await chat(biblePrompt(job.theme, job.context_prompt, settings, slugs), {
    jsonSchema: bibleSchema,
    maxTokens: 12_000,
    model: settings.textModel,
  });
  const bible = parseJsonLoose<Bible>(content);
  if (!bible.title || !Array.isArray(bible.chapters) || bible.chapters.length < settings.chapters) {
    throw new Error("A IA devolveu uma bíblia incompleta. Tente de novo.");
  }
  if (bible.characters?.some((c) => Number(c.age) < 18)) {
    throw new Error("A IA criou personagem menor de idade; gere novamente.");
  }

  // Slug único a partir do título.
  const base = slugify(bible.title);
  let slug = base;
  for (let i = 2; ; i++) {
    const { data: taken } = await supabase.from("stories").select("id").eq("slug", slug).neq("id", storyId).maybeSingle();
    if (!taken) break;
    slug = `${base}-${i}`;
  }

  await supabase
    .from("stories")
    .update({
      title: bible.title.slice(0, 120),
      slug,
      tagline: bible.subtitle?.slice(0, 200) || null,
      synopsis: bible.synopsis?.slice(0, 2000) ?? "",
      cover_brief: bible.cover_brief?.slice(0, 1500) || null,
      cover_alt: bible.cover_alt?.slice(0, 200) || null,
    })
    .eq("id", storyId);

  // A intensidade vem do formulário (as tags leve/media/intensa têm o mesmo slug); a IA escolhe o resto.
  const tagIds = (tags ?? [])
    .filter((t) => (t.kind === "intensity" ? t.slug === settings.intensity : bible.tags?.includes(t.slug)))
    .map((t) => t.id);
  await supabase.from("story_tags").delete().eq("story_id", storyId);
  if (tagIds.length) await supabase.from("story_tags").insert(tagIds.map((tag_id) => ({ story_id: storyId, tag_id })));

  const chapters = bible.chapters.slice(0, settings.chapters).map((c, i) => ({
    story_id: storyId,
    number: i + 1,
    title: (c.title || `Capítulo ${i + 1}`).slice(0, 160),
  }));
  const { data: saved, error } = await supabase.from("chapters").upsert(chapters, { onConflict: "story_id,number" }).select("id");
  if (error) throw error;
  await supabase.from("chapter_contents").upsert((saved ?? []).map((c) => ({ chapter_id: c.id })), { onConflict: "chapter_id", ignoreDuplicates: true });

  await supabase.from("generation_jobs").update({ bible: bible as unknown as Json }).eq("id", job.id);
  return { result: { title: bible.title }, costUsd };
}

async function runCover(supabase: Supabase, bible: Bible, storyId: string): Promise<Executed> {
  const prompt = buildCoverPrompt({ title: bible.title, brief: `${bible.cover_brief}\nCharacters: ${bible.characters.map((c) => c.visual).join("; ")}`, tags: bible.tags });
  const [image] = await generateImages(prompt, { variants: 1, aspect: "3:4" });
  if (!image) throw new Error("A Venice não devolveu a capa.");
  const path = `${storyId}/${Date.now()}.webp`;
  const { error } = await supabase.storage.from("covers").upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a capa.");
  await supabase.from("stories").update({ cover_path: path }).eq("id", storyId);
  return { result: { path } };
}

async function runChapterText(supabase: Supabase, job: Job, bible: Bible, settings: GenerationSettings, storyId: string, number: number): Promise<Executed> {
  const summaries: string[] = [];
  for (let n = 1; n < number; n++) {
    const prev = await stepResult<ChapterDraft>(supabase, job.id, "chapter_text", n);
    if (prev?.summary) summaries.push(prev.summary);
  }
  let previousEnding = "";
  if (number > 1) {
    const prevId = await chapterId(supabase, storyId, number - 1);
    const { data } = await supabase.from("chapter_contents").select("body").eq("chapter_id", prevId).maybeSingle();
    previousEnding = (data?.body ?? "").replace(/\{\{asset:[^}]+\}\}/g, "").trim().slice(-1200);
  }

  const { content, costUsd } = await chat(chapterPrompt(bible, settings, number, summaries, previousEnding), {
    jsonSchema: chapterSchema,
    // Português gasta ~2,5–3 tokens por palavra, o JSON escapa aspas/quebras e modelos
    // de raciocínio usam o mesmo limite para "pensar". Folga grande; paga-se só o usado.
    maxTokens: Math.min(16_000, Math.ceil(settings.wordsPerChapter * 4) + 3_000),
    model: settings.textModel,
    // O roteiro já vem da bíblia: escrever o capítulo não precisa de raciocínio longo.
    disableThinking: true,
  });
  const draft = parseJsonLoose<ChapterDraft>(content);
  const body = (draft.body ?? "").replace(/\r\n/g, "\n").trim();
  const words = countWords(body);
  if (words < settings.wordsPerChapter * 0.5) throw new Error(`Capítulo ${number} veio curto demais (${words} palavras). Tente de novo.`);

  const id = await chapterId(supabase, storyId, number);
  await supabase.from("chapter_contents").upsert({ chapter_id: id, body }, { onConflict: "chapter_id" });
  await supabase.from("chapters").update({ word_count: words }).eq("id", id);
  return { result: { summary: draft.summary, image_prompt: draft.image_prompt, ambient_prompt: draft.ambient_prompt, words }, costUsd };
}

async function runChapterImage(supabase: Supabase, job: Job, bible: Bible, storyId: string, number: number): Promise<Executed> {
  const draft = await stepResult<ChapterDraft>(supabase, job.id, "chapter_text", number);
  const scene = draft?.image_prompt || bible.chapters.find((c) => c.number === number)?.outline || bible.cover_brief;
  const [image] = await generateImages(sceneImagePrompt(scene, bible), { variants: 1, aspect: "16:9" });
  if (!image) throw new Error("A Venice não devolveu a imagem do capítulo.");

  const id = await chapterId(supabase, storyId, number);
  const path = `${id}/${randomUUID()}.webp`;
  const { error } = await supabase.storage.from("chapter-media").upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a imagem do capítulo.");
  const { data: asset, error: assetError } = await supabase
    .from("chapter_assets")
    .insert({ chapter_id: id, kind: "image", path, caption: null })
    .select("id")
    .single();
  if (assetError) throw assetError;

  const { data: content } = await supabase.from("chapter_contents").select("body").eq("chapter_id", id).single();
  await supabase.from("chapter_contents").update({ body: insertAssetMarker(content?.body ?? "", asset.id) }).eq("chapter_id", id);
  return { result: { asset_id: asset.id } };
}

async function runNarration(supabase: Supabase, storyId: string, number: number): Promise<Executed> {
  const id = await chapterId(supabase, storyId, number);
  const { data: content } = await supabase.from("chapter_contents").select("body").eq("chapter_id", id).single();
  const text = plainTextForNarration(content?.body ?? "");
  if (!text) throw new Error(`Capítulo ${number} sem texto para narrar.`);

  // Até 4.096 caracteres por chamada: narra em pedaços e junta os MP3.
  const parts: Buffer[] = [];
  for (const chunk of splitForTts(text, TTS_MAX_CHARS)) parts.push(await speech(chunk));
  const path = `${id}/narracao-${randomUUID().slice(0, 8)}.mp3`;
  const { error } = await supabase.storage.from("chapter-media").upload(path, concatMp3(parts), { contentType: "audio/mpeg" });
  if (error) throw new Error("Falha ao salvar a narração.");

  const { data: old } = await supabase.from("chapters").select("narration_path").eq("id", id).single();
  await supabase.from("chapters").update({ narration_path: path }).eq("id", id);
  if (old?.narration_path) await supabase.storage.from("chapter-media").remove([old.narration_path]);
  return { result: { path, characters: text.length, chunks: parts.length } };
}

async function runAmbient(supabase: Supabase, job: Job, storyId: string, step: Step): Promise<Executed> {
  const number = step.chapter_number!;
  if (!step.external_id) {
    const draft = await stepResult<ChapterDraft>(supabase, job.id, "chapter_text", number);
    // Sufixo primeiro: o prompt é cortado em 450 caracteres e a instrução não pode se perder.
    const prompt = `Seamless loopable ambience, no voices, no lyrics. ${draft?.ambient_prompt || "soft intimate room ambience at night"}`;
    const queueId = await queueAudio(prompt, veniceModels.sfxSeconds());
    await supabase.from("generation_steps").update({ status: "waiting", external_id: queueId }).eq("id", step.id);
    return "waiting";
  }

  const audio = await retrieveAudio(step.external_id);
  if (!audio) return "waiting";

  const id = await chapterId(supabase, storyId, number);
  const ext = audio.mime.includes("wav") ? "wav" : audio.mime.includes("ogg") ? "ogg" : "mp3";
  const path = `${id}/ambiente-${randomUUID().slice(0, 8)}.${ext}`;
  const { error } = await supabase.storage.from("chapter-media").upload(path, audio.data, { contentType: audio.mime });
  if (error) throw new Error("Falha ao salvar o som ambiente.");
  // Um som ambiente por capítulo: substitui o anterior.
  const { data: olds } = await supabase.from("chapter_assets").select("id, path").eq("chapter_id", id).eq("kind", "ambient");
  if (olds?.length) {
    await supabase.storage.from("chapter-media").remove(olds.map((o) => o.path));
    await supabase.from("chapter_assets").delete().in("id", olds.map((o) => o.id));
  }
  await supabase.from("chapter_assets").insert({ chapter_id: id, kind: "ambient", path, caption: "Som ambiente" });
  await completeAudio(step.external_id);
  return { result: { path } };
}
