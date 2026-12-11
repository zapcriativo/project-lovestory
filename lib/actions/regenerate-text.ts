"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { eq } from "drizzle-orm";
import { viewerDb } from "@/lib/db/client";
import { stories, story_assets, story_translations } from "@/lib/db/schema";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { isAllowedTextModel } from "@/lib/ai/models";
import { regenerateTextCostLines, regenerateTextCostUsd } from "@/lib/ai/estimate";
import { checkTextInstruction, textRegenWarnings } from "@/lib/ai/regen-text";
import { createRegenerateTextJob, regenerateTextInfo, restoreStoryTextBackup, RegenerateTextError } from "@/lib/ai/pipeline";
import { publicErrorMessage } from "@/lib/safe-error";

// "Gerar novo texto com IA" (admin): reescreve o texto do ORIGINAL (bíblia + partes) com o elenco ATUAL da história e substitui
// o texto ao fim do job (acompanhado em /admin/gerar/<jobId>). O anterior fica em `story_text_backups` (restoreStoryText desfaz).
// Título, sinopse, slug, personagens, capa, imagens, narração e traduções não mudam; os avisos dizem o que ficou desatualizado.

const storyIdSchema = z.uuid();
/** Diferença aceita entre o valor mostrado e o recalculado (arredondamento), como nas traduções. */
const CONFIRM_TOLERANCE_USD = 0.0005;

export type RegenerateTextEstimate =
  | {
      ok: true;
      /** US$ do job (bíblia + partes); é o que `regenerateStoryText` exige em `confirmedCostUsd`. */
      totalUsd: number;
      bibleUsd: number;
      partsUsd: number;
      parts: number;
      wordsPerPart: number;
      minutes: number;
      intensity: "leve" | "media" | "intensa";
      /** Personagens que serão usadas: as ligadas à história agora (kind: "individual" | "couple"). Mostre antes de confirmar. */
      cast: { id: string; name: string; kind: string }[];
      /** O elenco difere do da geração anterior: o título, a chamada e a sinopse podem citar personagens antigas. */
      castChanged: boolean;
      /** Não havia job de geração com bíblia: tema = título, contexto = sinopse. */
      fromFallback: boolean;
      /** Há geração de texto em andamento nesta história (a tela pode levar o admin até ela); `regenerateStoryText` recusa. */
      runningJobId: string | null;
      /** Já existe texto anterior guardado: `restoreStoryText` está disponível. */
      hasBackup: boolean;
      /** Avisos do que ficará desatualizado ao substituir (os mesmos do fim do job). */
      warnings: string[];
    }
  | { ok: false; error: string };

/**
 * Antes de gerar: custo e elenco que o job usaria (não cria nada). Erros (pt-BR): história inválida/inexistente, sem
 * personagens ligadas, quem narra saiu do elenco.
 */
export async function estimateRegenerateText(storyId: string, opts: { instruction?: string; textModel?: string } = {}): Promise<RegenerateTextEstimate> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  if (!id.success) return { ok: false, error: "História inválida." };
  const checked = checkTextInstruction(opts.instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  try {
    const info = await viewerDb(admin.id)((tx) => regenerateTextInfo(tx, id.data, { instruction: checked.instruction }));
    const lines = regenerateTextCostLines(info.parts);
    const total = lines.totalUsd;
    const flags = await storyFlags(admin.id, id.data);
    return {
      ok: true,
      totalUsd: Math.round(total * 10000) / 10000,
      bibleUsd: lines.bibleUsd,
      partsUsd: lines.partsUsd,
      parts: info.parts,
      wordsPerPart: info.wordsPerPart,
      minutes: info.minutes,
      intensity: info.intensity,
      cast: info.cast,
      castChanged: info.castChanged,
      fromFallback: info.fromFallback,
      runningJobId: info.runningJobId,
      hasBackup: info.hasBackup,
      warnings: textRegenWarnings({ ...flags, castChanged: info.castChanged }),
    };
  } catch (e) {
    if (e instanceof RegenerateTextError) return { ok: false, error: e.message };
    return { ok: false, error: publicErrorMessage(e, "Não foi possível calcular o custo.") };
  }
}

async function storyFlags(userId: string, storyId: string) {
  return viewerDb(userId)(async (tx) => {
    const [s] = await tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, storyId)).limit(1);
    const assets = await tx.select({ kind: story_assets.kind }).from(story_assets).where(eq(story_assets.story_id, storyId));
    const tr = await tx.select({ language: story_translations.language }).from(story_translations).where(eq(story_translations.story_id, storyId));
    return {
      hasNarration: Boolean(s?.narration_path),
      hasImages: assets.some((a) => ["image", "intimate_image", "listen_image"].includes(a.kind)),
      hasAmbientScenes: assets.some((a) => a.kind === "ambient_scene"),
      translationLanguages: tr.map((t) => t.language),
    };
  });
}

export type RegenerateTextResult = { ok: true; jobId: string; estimatedCostUsd: number } | { ok: false; error: string; runningJobId?: string };

/**
 * Cria o job que reescreve o texto (passos `bible` + `part_text`; a tela leva a /admin/gerar/<jobId>, que roda um passo por
 * vez). EXIGE `confirmedCostUsd` = `totalUsd` de `estimateRegenerateText` (se mudou, recusa e diz o novo valor). `instruction`
 * opcional (até 500 caracteres; recusa menores, coerção/violência e pessoas reais); `textModel` opcional (precisa estar na
 * lista permitida). Só um job de texto por história (`runningJobId`). O texto antigo só é trocado quando TODAS as partes
 * ficam prontas; falha no meio não muda nada. O resultado do último passo traz `warnings`.
 * Erros (pt-BR): sem VENICE_API_KEY, história/instrução/modelo inválidos, custo ausente/diferente, sem elenco, narrador fora do
 * elenco, geração em andamento.
 */
export async function regenerateStoryText(storyId: string, opts: { instruction?: string; textModel?: string; confirmedCostUsd: number }): Promise<RegenerateTextResult> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  if (!id.success) return { ok: false, error: "História inválida." };
  const checked = checkTextInstruction(opts?.instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  const confirmed = z.number().finite().min(0).safeParse(opts?.confirmedCostUsd);
  if (!confirmed.success) return { ok: false, error: "Confirme o custo antes de gerar o texto." };
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para gerar com IA." };
  const textModel = opts.textModel?.trim() || undefined;
  if (textModel && !isAllowedTextModel(textModel, veniceModels.text())) return { ok: false, error: "Modelo de texto inválido." };

  try {
    const info = await viewerDb(admin.id)((tx) => regenerateTextInfo(tx, id.data, { instruction: checked.instruction }));
    if (info.runningJobId) return { ok: false, error: new RegenerateTextError("Já existe uma geração de texto em andamento nesta história.").message, runningJobId: info.runningJobId };
    const total = regenerateTextCostUsd(info.parts);
    if (Math.abs(total - confirmed.data) > CONFIRM_TOLERANCE_USD) return { ok: false, error: `O custo mudou: agora é US$ ${total.toFixed(2)}. Confira e confirme de novo.` };
    const { jobId } = await createRegenerateTextJob({ storyId: id.data, userId: admin.id, instruction: checked.instruction, textModel });
    revalidatePath(`/admin/historias/${id.data}`);
    return { ok: true, jobId, estimatedCostUsd: Math.round(total * 10000) / 10000 };
  } catch (e) {
    if (e instanceof RegenerateTextError) return { ok: false, error: e.message, ...(e.runningJobId ? { runningJobId: e.runningJobId } : {}) };
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a geração do texto.") };
  }
}

export type RestoreTextResult = { ok: true; words: number } | { ok: false; error: string; runningJobId?: string };

/**
 * Desfazer: volta o texto guardado antes da última substituição (e a marcação da cena, o plano do modo ouvir e o do ambiente
 * que ele tinha). O texto que sai vira o novo backup (desfazer de novo refaz). Erros: história inválida, sem texto anterior,
 * geração de texto em andamento.
 */
export async function restoreStoryText(storyId: string): Promise<RestoreTextResult> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  if (!id.success) return { ok: false, error: "História inválida." };
  try {
    const { words } = await restoreStoryTextBackup({ storyId: id.data, userId: admin.id });
    revalidatePath("/", "layout");
    return { ok: true, words };
  } catch (e) {
    if (e instanceof RegenerateTextError) return { ok: false, error: e.message, ...(e.runningJobId ? { runningJobId: e.runningJobId } : {}) };
    return { ok: false, error: publicErrorMessage(e, "Não foi possível restaurar o texto.") };
  }
}
