"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { and, eq } from "drizzle-orm";
import { viewerDb } from "@/lib/db/client";
import { generation_jobs, stories, story_contents } from "@/lib/db/schema";
import { createAmbientJob, createMusicJob } from "@/lib/ai/pipeline";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { AMBIENT_MAX_SEGMENTS, ambientPlanMaxCostUsd } from "@/lib/ai/estimate";
import { musicCostUsd } from "@/lib/ai/music";

/** Análise da cena íntima quando a história ainda não tem (≈ US$ 0,008, lib/ai/estimate.ts). */
const SCENE_ANALYSIS_USD = 0.008;

// Som ambiente de uma história existente. Escrito com a sessão do admin (RLS: só admin cria gerações,
// grava story_assets e sobe arquivos em story-media).

export type AmbientActionResult = { ok: true; jobId: string; estimatedCostUsd: number; maxSegments: number } | { ok: false; error: string };

export type AmbientEstimate =
  | {
      ok: true;
      /** US$ no PIOR caso: análise do texto + até `maxSegments` faixas (o real fica entre 1 faixa e este valor). Só referência. */
      estimatedCostUsd: number;
      /** No máximo quantos trechos (faixas) a história ganha. */
      maxSegments: number;
      /** Segundos de cada faixa (VENICE_SFX_SECONDS). */
      secondsPerTrack: number;
      /** Já existe uma geração de ambiente em andamento (gerar de novo devolve o mesmo jobId, sem cobrar de novo). */
      runningJobId: string | null;
    }
  | { ok: false; error: string };

/**
 * Antes de gerar: quanto custa (no máximo) o ambiente por trecho, para a confirmação do admin. Não cria nada.
 * Erros: história inválida/inexistente; "A história ainda não tem texto.".
 */
export async function estimateAmbient(storyId: string): Promise<AmbientEstimate> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const db = viewerDb(viewer.id);
  const data = await db(async (tx) => {
    const [story] = await tx.select({ id: stories.id }).from(stories).where(eq(stories.id, parsed.data)).limit(1);
    const [content] = story ? await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, parsed.data)).limit(1) : [];
    const running = story
      ? await tx
          .select({ id: generation_jobs.id, settings: generation_jobs.settings })
          .from(generation_jobs)
          .where(and(eq(generation_jobs.story_id, parsed.data), eq(generation_jobs.status, "running")))
      : [];
    return { story, content, running };
  });
  if (!data.story) return { ok: false, error: "História não encontrada." };
  if (!data.content?.body.trim()) return { ok: false, error: "A história ainda não tem texto." };
  const seconds = veniceModels.sfxSeconds();
  const runningJobId = data.running.find((j) => (j.settings as { ambientOnly?: boolean } | null)?.ambientOnly)?.id ?? null;
  return { ok: true, estimatedCostUsd: ambientPlanMaxCostUsd(seconds), maxSegments: AMBIENT_MAX_SEGMENTS, secondsPerTrack: seconds, runningJobId };
}

/**
 * Gera (ou gera de novo) o som ambiente POR TRECHO da história. Cria uma geração com os passos `ambient_plan` (a IA
 * divide o texto por lugar; falhou? um trecho só) e `ambient` (uma faixa por trecho) e devolve o `jobId`: a tela leva
 * o admin para /admin/gerar/<jobId>, que roda os passos (fila da Venice, ~30–90 s). Substitui o ambiente anterior
 * (único ou por trecho) só quando o novo fica pronto. Já existe uma geração de ambiente em andamento para a história:
 * devolve o mesmo `jobId` (não cobra de novo). Use `estimateAmbient` antes para mostrar o custo.
 * `estimatedCostUsd` = análise + até AMBIENT_MAX_SEGMENTS × (VENICE_SFX_SECONDS × US$ 0,0023); 20 s ≈ US$ 0,046 a faixa.
 */
export async function generateAmbient(storyId: string): Promise<AmbientActionResult> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para gerar o som ambiente." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const { jobId } = await createAmbientJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    return { ok: true, jobId, estimatedCostUsd: ambientPlanMaxCostUsd(veniceModels.sfxSeconds()), maxSegments: AMBIENT_MAX_SEGMENTS };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar o som ambiente.") };
  }
}

export type SceneMusicActionResult =
  | {
      ok: true;
      jobId: string;
      estimatedCostUsd: number;
      /** true = a geração também roda a análise da cena íntima (a história ainda não tinha). */
      analysis: boolean;
    }
  | { ok: false; error: string };

/**
 * "Gerar música da cena": música instrumental suave para a cena íntima principal de uma história existente,
 * SEM renarrar. Cria uma geração com o passo `music` (e `intimate_scene` antes, se a história ainda não tem a
 * análise) e devolve o `jobId`: a tela leva o admin para /admin/gerar/<jobId> (fila da Venice, ~30–120 s).
 * A marcação da cena em segundos da narração atual é estimada (proporção do texto); renarrar dá a exata.
 * Erros: sem Venice; história inválida/inexistente; "A análise não achou cena íntima…"; sem análise e sem
 * roteiro da geração. Já existe uma em andamento: devolve o mesmo `jobId` (não cobra de novo).
 * `estimatedCostUsd` = VENICE_MUSIC_SECONDS no VENICE_MUSIC_MODEL (+ análise, se precisar).
 */
export async function generateSceneMusic(storyId: string): Promise<SceneMusicActionResult> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para gerar a música da cena." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const { jobId, analysis } = await createMusicJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    const music = musicCostUsd(veniceModels.musicSeconds(), veniceModels.music());
    return { ok: true, jobId, analysis, estimatedCostUsd: music + (analysis ? SCENE_ANALYSIS_USD : 0) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a música da cena.") };
  }
}
