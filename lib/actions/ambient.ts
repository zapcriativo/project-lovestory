"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createAmbientJob } from "@/lib/ai/pipeline";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { ambientCostUsd } from "@/lib/ai/estimate";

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
    return { ok: false, error: e instanceof Error ? e.message : "Não foi possível iniciar o som ambiente." };
  }
}
