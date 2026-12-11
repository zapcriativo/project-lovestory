"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { viewerDb } from "@/lib/db/client";
import { stories } from "@/lib/db/schema";
import { signStoryMediaFor } from "@/lib/story-media";
import { veniceEnabled } from "@/lib/venice/client";
import { checkRegenInstruction } from "@/lib/ai/image-regen";
import { createRegenerateImagesJob, ListenImagesBusyError, regenerateImagesInfo, regenerateOneImage, type RegenerateImagesInfo } from "@/lib/ai/pipeline";
import { publicErrorMessage } from "@/lib/safe-error";

// "Refazer imagem" e "Refazer todas as imagens" do modo ouvir (admin). Refazer = gerar DE NOVO pelo mesmo caminho da geração
// original (mesmo trecho, personagens, roupa, lugar, paleta e cor/luz, atos e pose; Seedream e, se falhar, Qwen), com
// enquadramento novo, e TROCAR o arquivo do mesmo `story_assets` (mesmo `assetId`, mesma posição no texto e no modo ouvir).
// A antiga só é apagada depois de a nova estar gravada. Escrito como o admin logado (RLS); nenhuma transação fica aberta
// durante a Venice nem o S3. As regras de segurança das imagens (adultos 21+, sem close genital, sem penetração em primeiro
// plano, sem fluidos, texto explícito nunca vai ao prompt) são as da geração.

const idsSchema = z.object({ storyId: z.uuid(), assetId: z.uuid() });
const storyIdSchema = z.uuid();
/** Diferença aceita entre o valor mostrado e o recalculado (arredondamento), como nas traduções. */
const CONFIRM_TOLERANCE_USD = 0.0005;

export type RegenerateListenImageResult =
  | {
      ok: true;
      /** URL assinada (1 h) da imagem nova, como a de `editListenImage`. */
      url: string;
      /** US$ gastos (imagem, fallback no Qwen e, se faltava rastro da geração, a descrição do momento). */
      costUsd: number;
      /** A imagem não tinha rastro da geração: o momento foi descrito agora pela IA de texto. */
      described: boolean;
    }
  | { ok: false; error: string; /** Há uma geração de imagens em andamento nesta história (a tela pode levar o admin até ela). */ runningJobId?: string };

/**
 * Admin: refaz UMA imagem (`image`, `intimate_image` ou `listen_image`) do zero, pelo mesmo caminho da geração. `instruction`
 * é opcional (vazia = nenhuma; até 500 caracteres; mesma validação do "Editar imagem": recusa menores, coerção/violência e
 * pessoas reais; texto explícito é sanitizado antes de ir ao prompt). Imagem íntima mantém todas as regras (21+; avatar
 * só como base se TODOS os participantes têm 21+, senão sai do zero; safe_mode desligado; Qwen se borrar/bloquear).
 * Substitui o arquivo mantendo o `assetId`. Recusa se há uma geração de imagens do modo ouvir em andamento.
 * Erros (`error`, pt-BR): imagem inválida/não encontrada, instrução inválida, geração desativada (sem VENICE_API_KEY),
 * borrada/bloqueada pela Venice, falha ao salvar, geração em andamento.
 */
export async function regenerateListenImage(storyId: string, assetId: string, instruction?: string): Promise<RegenerateListenImageResult> {
  const admin = await requireAdmin();
  const ids = idsSchema.safeParse({ storyId, assetId });
  if (!ids.success) return { ok: false, error: "Imagem inválida." };
  const checked = checkRegenInstruction(instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!veniceEnabled()) return { ok: false, error: "A geração com IA está desativada (defina VENICE_API_KEY)." };

  const result = await regenerateOneImage({ storyId: ids.data.storyId, assetId: ids.data.assetId, userId: admin.id, instruction: checked.instruction });
  if (!result.ok) return { ok: false, error: result.error, ...(result.busyJobId ? { runningJobId: result.busyJobId } : {}) };

  const [story] = await viewerDb(admin.id)((tx) => tx.select({ slug: stories.slug }).from(stories).where(eq(stories.id, ids.data.storyId)).limit(1));
  revalidatePath(`/admin/historias/${ids.data.storyId}`);
  if (story) revalidatePath(`/historia/${story.slug}`);
  revalidatePath("/ler/[slug]", "page");

  const urls = await signStoryMediaFor(admin.id, [result.path]);
  const url = urls.get(result.path);
  if (!url) return { ok: false, error: "Imagem refeita, mas não foi possível gerar o link. Atualize a página." };
  return { ok: true, url, costUsd: Math.round(result.costUsd * 10000) / 10000, described: result.described };
}

export type RegenerateImagesEstimate =
  | ({
      ok: true;
      /** US$ médio por imagem (totalUsd / count; 0 sem imagens). */
      perImageUsd: number;
      /** Já existe uma geração de imagens do modo ouvir em andamento nesta história (gerar mais ou refazer todas). */
      runningJobId: string | null;
      /** A que está em andamento é de "refazer todas" (pedir de novo devolve o mesmo job, sem cobrar de novo). */
      runningRegenerate: boolean;
    } & Omit<RegenerateImagesInfo, "running">)
  | { ok: false; error: string };

/**
 * Antes de refazer: quantas imagens a história tem e quanto custa refazer cada uma e todas (não cria nada).
 *  - `count`, `sceneCount`, `intimateCount`;
 *  - `sceneUsd` / `intimateUsd`: US$ de refazer UMA imagem de cena / íntima (mostre "~US$ x" antes do clique);
 *  - `images[]`: cada imagem em ordem de aparição (`assetId`, `kind`, `intimate`, `paragraph`) com `unitUsd` (o custo de
 *    refazer só ela, já somando a descrição pela IA quando `needsDescription`);
 *  - `withoutTrace` / `describeUsd`: imagens sem rastro da geração (antigas do modo ouvir) e a chamada de texto que as descreve;
 *  - `totalUsd`: o valor que `regenerateAllListenImages` exige em `confirmedCostUsd`.
 * São referência: borrada/bloqueada, o Qwen (2ª opção) também cobra no custo real. Erros: história inválida/inexistente.
 */
export async function estimateRegenerateListenImages(storyId: string): Promise<RegenerateImagesEstimate> {
  const admin = await requireAdmin();
  const parsed = storyIdSchema.safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const db = viewerDb(admin.id);
  const [story] = await db((tx) => tx.select({ id: stories.id }).from(stories).where(eq(stories.id, parsed.data)).limit(1));
  if (!story) return { ok: false, error: "História não encontrada." };
  const { running, ...info } = await regenerateImagesInfo(db, parsed.data);
  return {
    ok: true,
    ...info,
    perImageUsd: info.count ? Math.round((info.totalUsd / info.count) * 10000) / 10000 : 0,
    runningJobId: running?.id ?? null,
    runningRegenerate: Boolean(running?.regenerate),
  };
}

export type RegenerateAllResult =
  | {
      ok: true;
      jobId: string;
      /** Já havia um "refazer todas" em andamento: devolve o mesmo job (não cobra de novo). */
      reused: boolean;
      /** US$ estimados (o mesmo `totalUsd` de estimateRegenerateListenImages). */
      estimatedCostUsd: number;
    }
  | { ok: false; error: string; runningJobId?: string };

/**
 * "Refazer todas as imagens" do modo ouvir: cria um job com um passo `listen_images` e devolve o `jobId` (a tela leva a
 * /admin/gerar/<jobId>, que roda os passos em lotes e mostra "X de N imagens"; ~1–3 min por lote). `instruction` = pedido
 * opcional comum a todas ("" = sem instrução; mesma validação da imagem avulsa). EXIGE `confirmedCostUsd` = o `totalUsd`
 * mostrado por `estimateRegenerateListenImages`; se mudou, recusa e diz o novo valor. Cada imagem troca o arquivo do mesmo
 * `assetId` assim que fica pronta; as que falharem continuam como estavam e o passo mostra o erro (dá para tentar de novo
 * só as que faltam). Já há um "refazer todas" em andamento: devolve o mesmo job. Já há um "gerar mais imagens" em
 * andamento: recusa (`runningJobId`).
 * Erros (pt-BR): sem VENICE_API_KEY, história inválida, instrução inválida, custo ausente/diferente, sem imagens, geração em andamento.
 */
export async function regenerateAllListenImages(storyId: string, instruction: string, confirmedCostUsd: number): Promise<RegenerateAllResult> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  if (!id.success) return { ok: false, error: "História inválida." };
  const checked = checkRegenInstruction(instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  const confirmed = z.number().finite().min(0).safeParse(confirmedCostUsd);
  if (!confirmed.success) return { ok: false, error: "Confirme o custo antes de refazer as imagens." };
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para refazer as imagens." };

  try {
    const db = viewerDb(admin.id);
    const [story] = await db((tx) => tx.select({ id: stories.id }).from(stories).where(eq(stories.id, id.data)).limit(1));
    if (!story) return { ok: false, error: "História não encontrada." };
    const info = await regenerateImagesInfo(db, id.data);
    if (info.running?.regenerate) return { ok: true, jobId: info.running.id, reused: true, estimatedCostUsd: info.totalUsd };
    if (info.running) return { ok: false, error: new ListenImagesBusyError(info.running.id).message, runningJobId: info.running.id };
    if (!info.count) return { ok: false, error: "Esta história ainda não tem imagens para refazer." };
    if (Math.abs(info.totalUsd - confirmed.data) > CONFIRM_TOLERANCE_USD) {
      return { ok: false, error: `O custo mudou: agora é US$ ${info.totalUsd.toFixed(2)}. Confira e confirme de novo.` };
    }
    const { jobId, reused } = await createRegenerateImagesJob({ storyId: id.data, userId: admin.id, instruction: checked.instruction });
    revalidatePath(`/admin/historias/${id.data}`);
    return { ok: true, jobId, reused, estimatedCostUsd: info.totalUsd };
  } catch (e) {
    if (e instanceof ListenImagesBusyError) return { ok: false, error: e.message, runningJobId: e.jobId };
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a geração das imagens.") };
  }
}
