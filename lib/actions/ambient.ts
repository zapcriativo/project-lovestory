"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createAmbientJob, createMusicJob } from "@/lib/ai/pipeline";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { ambientCostUsd } from "@/lib/ai/estimate";
import { musicCostUsd } from "@/lib/ai/music";

/** Análise da cena íntima quando a história ainda não tem (≈ US$ 0,008, lib/ai/estimate.ts). */
const SCENE_ANALYSIS_USD = 0.008;

// Som ambiente de uma história existente. Escrito com a sessão do admin (RLS: só admin cria gerações,
// grava story_assets e sobe arquivos em story-media).

export type AmbientActionResult = { ok: true; jobId: string; estimatedCostUsd: number } | { ok: false; error: string };

/**
 * Gera (ou gera de novo) só o som ambiente da história. Cria uma geração com o passo `ambient` e devolve o
 * `jobId`: a tela leva o admin para /admin/gerar/<jobId>, que roda o passo (fila da Venice, ~20–60 s).
 * O prompt vem do `ambient_prompt` da parte 1 da geração original; sem ele, do cenário da bíblia ou da
 * sinopse. Substitui o ambiente anterior só quando o novo fica pronto. Já existe uma geração de ambiente
 * em andamento para a história: devolve o mesmo `jobId` (não cobra de novo).
 * `estimatedCostUsd` = VENICE_SFX_SECONDS × US$ 0,0023 (20 s ≈ US$ 0,046).
 */
export async function generateAmbient(storyId: string): Promise<AmbientActionResult> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para gerar o som ambiente." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const { jobId } = await createAmbientJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    return { ok: true, jobId, estimatedCostUsd: ambientCostUsd(veniceModels.sfxSeconds()) };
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
