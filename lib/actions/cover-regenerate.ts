"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { coverUrl, requireAdmin } from "@/lib/data";
import { viewerDb } from "@/lib/db/client";
import { stories } from "@/lib/db/schema";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { imageCostUsd } from "@/lib/ai/estimate";
import { COVER_STYLE_CHOICES, normalizeCoverStyle, type CoverStyle, type CoverStyleChoice } from "@/lib/ai/cover-style";
import { regenerateCoverImage } from "@/lib/ai/pipeline";

// "Refazer capa" (admin). Gera UMA capa nova (3:4; Seedream e, se borrar/bloquear/falhar, Qwen Image 3 Pro com o MESMO prompt)
// no estilo pedido e troca `stories.cover_path` (o arquivo antigo só some depois do novo gravado). Custo mostrado antes e
// confirmado, como as outras ações de IA. Escrito como o admin logado (RLS); nenhuma transação fica aberta durante a Venice.

const CONFIRM_TOLERANCE_USD = 0.0005;
const inputSchema = z.object({
  storyId: z.uuid(),
  coverStyle: z.enum(COVER_STYLE_CHOICES).default("auto"),
});

export type CoverEstimate = { ok: true; costUsd: number; model: string; currentStyle: CoverStyle } | { ok: false; error: string };

/**
 * Antes de refazer: custo de UMA capa (`costUsd`, o valor que `regenerateStoryCover` exige em `confirmedCostUsd`; se o
 * Seedream borrar/bloquear, o Qwen de reserva também cobra e entra no custo real) e o estilo atual (`currentStyle`:
 * "sensual" | "romantic"; sem estilo gravado = "romantic"). Erros (pt-BR): história inválida/inexistente.
 */
export async function estimateRegenerateCover(storyId: string): Promise<CoverEstimate> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(storyId);
  if (!id.success) return { ok: false, error: "História inválida." };
  const [story] = await viewerDb(admin.id)((tx) => tx.select({ style: stories.cover_style }).from(stories).where(eq(stories.id, id.data)).limit(1));
  if (!story) return { ok: false, error: "História não encontrada." };
  const model = veniceModels.image();
  return { ok: true, costUsd: Math.round(imageCostUsd(model, 1) * 10000) / 10000, model, currentStyle: normalizeCoverStyle(story.style) };
}

export type RegenerateCoverActionResult =
  | {
      ok: true;
      /** Estilo concreto da capa nova ("auto" nunca volta: já resolvido). */
      coverStyle: CoverStyle;
      /** Caminho no bucket `covers` e a URL pública (`/media/...`, a mesma que as telas usam). */
      path: string;
      url: string | null;
      /** US$ realmente gastos (inclui o Qwen de reserva, se o Seedream não deu). */
      costUsd: number;
      /** true = o Seedream não deu (borrada/bloqueada/erro) e o Qwen gerou. */
      fallback: boolean;
    }
  | { ok: false; error: string };

/**
 * Admin: refaz a capa. `coverStyle`: "auto" (padrão: mantém o estilo gravado; sem ele, decide como a geração, ~35% sensual em
 * média/intensa, nunca em leve) | "sensual" (sugestiva, nunca explícita; na leve, mais contida) | "romantic". Escolha
 * explícita prevalece. `confirmedCostUsd` = o `costUsd` de `estimateRegenerateCover`. Grava `stories.cover_style`.
 * Erros (pt-BR): entrada inválida, sem VENICE_API_KEY, custo ausente/diferente (diz o novo valor), história inexistente,
 * borrada/bloqueada nos dois modelos, falha ao salvar.
 */
export async function regenerateStoryCover(input: { storyId: string; coverStyle?: CoverStyleChoice; confirmedCostUsd: number }): Promise<RegenerateCoverActionResult> {
  const admin = await requireAdmin();
  const parsed = inputSchema.safeParse({ storyId: input?.storyId, coverStyle: input?.coverStyle ?? "auto" });
  if (!parsed.success) return { ok: false, error: "Pedido inválido." };
  const confirmed = z.number().finite().min(0).safeParse(input?.confirmedCostUsd);
  if (!confirmed.success) return { ok: false, error: "Confirme o custo antes de refazer a capa." };
  if (!veniceEnabled()) return { ok: false, error: "A geração com IA está desativada (defina VENICE_API_KEY)." };

  const estimate = await estimateRegenerateCover(parsed.data.storyId);
  if (!estimate.ok) return estimate;
  if (Math.abs(estimate.costUsd - confirmed.data) > CONFIRM_TOLERANCE_USD) {
    return { ok: false, error: `O custo mudou: agora são US$ ${estimate.costUsd.toFixed(4)}. Confirme de novo.` };
  }

  const result = await regenerateCoverImage({ storyId: parsed.data.storyId, userId: admin.id, choice: parsed.data.coverStyle });
  if (!result.ok) return result;
  revalidatePath("/", "layout");
  return { ok: true, coverStyle: result.coverStyle, path: result.path, url: coverUrl(result.path), costUsd: Math.round(result.costUsd * 10000) / 10000, fallback: result.fallback };
}
