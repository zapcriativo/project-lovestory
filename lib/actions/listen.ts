"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { viewerDb } from "@/lib/db/client";
import { generation_jobs, stories } from "@/lib/db/schema";
import { createListenImagesJob, listenImagesInfo } from "@/lib/ai/pipeline";
import { veniceEnabled } from "@/lib/venice/client";

// Imagens do modo ouvir de uma história existente ("Gerar mais imagens"). Escrito como o admin logado (RLS:
// só admin cria gerações, grava story_assets/story_contents e sobe arquivos em story-media). Histórias
// publicadas só mudam por esta ação.

export type ListenImagesEstimate =
  | {
      ok: true;
      /** Imagens novas que faltam para chegar a ~1 por minuto (mínimo 3). 0 = já tem o bastante. */
      count: number;
      /**
       * TODAS as imagens que a história já tem no modo ouvir = `inText` + `listen` (o mesmo total que a página da
       * geração mostra ao terminar). Até dez/2026 era só `inText` (bug: "tem 3" depois de salvar 4 extras).
       */
      existing: number;
      /** Imagens no texto (a de cena e as íntimas). */
      inText: number;
      /** Imagens extras do modo ouvir (`listen_image` no listen_plan). */
      listen: number;
      /** Meta total de imagens do modo ouvir (round(minutos da narração), mínimo 3). */
      target: number;
      /** Minutos da narração gravada (ou estimados pelo tamanho do texto, se ainda não há narração). */
      minutes: number;
      /** Das novas, quantas devem ser íntimas (dentro da cena principal; média e intensa). */
      intimate: number;
      /** US$: chamada de texto dos momentos + imagens (cena e íntimas). Só referência. */
      estimatedCostUsd: number;
      /** Já existe uma geração de imagens do modo ouvir em andamento (gerar de novo devolve o mesmo jobId). */
      runningJobId: string | null;
    }
  | { ok: false; error: string };

/**
 * Antes de gerar: quantas imagens faltam e quanto custa, para a confirmação do admin. Não cria nada.
 * Erros: história inválida/inexistente; sem texto.
 */
export async function estimateListenImages(storyId: string): Promise<ListenImagesEstimate> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const db = viewerDb(viewer.id);
  const [story] = await db((tx) => tx.select({ id: stories.id }).from(stories).where(eq(stories.id, parsed.data)).limit(1));
  if (!story) return { ok: false, error: "História não encontrada." };
  const info = await listenImagesInfo(db, parsed.data);
  if (!info.hasText) return { ok: false, error: "A história ainda não tem texto." };
  const running = await db((tx) =>
    tx
      .select({ id: generation_jobs.id, settings: generation_jobs.settings })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, parsed.data), eq(generation_jobs.status, "running"))),
  );
  const pending = running.find((j) => (j.settings as { listenImagesOnly?: boolean } | null)?.listenImagesOnly);
  return {
    ok: true,
    count: info.needed,
    existing: info.existing.length,
    inText: info.inText,
    listen: info.listen,
    target: info.target,
    minutes: Math.round(info.minutes * 10) / 10,
    intimate: info.expectedIntimate,
    estimatedCostUsd: info.estimatedCostUsd,
    runningJobId: pending?.id ?? null,
  };
}

export type ListenImagesActionResult =
  | {
      ok: true;
      jobId: string;
      /** US$ estimados (o mesmo de estimateListenImages). */
      estimatedCostUsd: number;
      /** Imagens novas que serão geradas. */
      count: number;
    }
  | { ok: false; error: string };

/**
 * "Gerar mais imagens": cria uma geração só com o passo `listen_images` e devolve o `jobId`: a tela leva o admin
 * para /admin/gerar/<jobId> (a mesma página que roda os passos; as imagens saem em lotes, ~1–3 min no total).
 * Não mexe no texto nem na narração; história sem tempo por parágrafo ganha a estimativa (sem renarrar). Gera só o
 * que falta para a meta (contando as atuais) e ACRESCENTA as novas: as `listen_image` atuais ficam. Já existe uma em
 * andamento: devolve o mesmo `jobId` (não cobra de novo).
 * Erros: sem VENICE_API_KEY; história inválida/inexistente; sem texto; "já tem imagens suficientes".
 */
export async function generateListenImages(storyId: string): Promise<ListenImagesActionResult> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para gerar as imagens do modo ouvir." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const { jobId, info } = await createListenImagesJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    return { ok: true, jobId, estimatedCostUsd: info.estimatedCostUsd, count: info.needed };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar as imagens do modo ouvir.") };
  }
}
