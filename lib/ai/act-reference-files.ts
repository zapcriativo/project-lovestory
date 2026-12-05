import "server-only";
import { and, asc, desc, eq, inArray } from "drizzle-orm";
import type { DbRunner, Tx } from "@/lib/db/client";
import { act_references, generation_jobs, generation_steps } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import { actForPose, isActId } from "@/lib/ai/acts";
import { pickActReference } from "@/lib/ai/act-reference";

// Leitura das imagens de referência de pose para a IA (geração e edição de imagem íntima). Roda sempre como o admin
// logado (RLS da tabela é só admin); o arquivo vem do bucket privado `act-references`, nunca por URL.

/** Caminhos das referências de cada ato pedido (ato sem referência não entra no mapa). */
export async function loadActReferencePaths(db: DbRunner, actIds: readonly (string | undefined)[]): Promise<Map<string, string[]>> {
  const ids = [...new Set(actIds.filter((a): a is string => !!a && isActId(a)))];
  const out = new Map<string, string[]>();
  if (!ids.length) return out;
  const rows = await db((tx) =>
    tx.select({ act_id: act_references.act_id, path: act_references.path }).from(act_references).where(inArray(act_references.act_id, ids)).orderBy(asc(act_references.act_id), asc(act_references.position)),
  );
  for (const r of rows) out.set(r.act_id, [...(out.get(r.act_id) ?? []), r.path]);
  return out;
}

/**
 * Sorteia uma referência do ato e devolve a imagem em base64; sem referência, ou falha ao ler o arquivo = null (a
 * imagem sai como antes, sem referência).
 */
export async function drawActReferenceImage(paths: ReadonlyMap<string, string[]> | undefined, actId: string | undefined, rand: () => number = Math.random): Promise<string | null> {
  const path = pickActReference(actId ? paths?.get(actId) : undefined, rand);
  if (!path) return null;
  try {
    const { data, error } = await storage("act-references").download(path);
    if (error || !data) return null;
    return Buffer.from(await data.arrayBuffer()).toString("base64");
  } catch {
    return null;
  }
}

type IntimateImageRecord = { asset_id?: unknown; act?: unknown; pose?: unknown };

/**
 * Ato de uma imagem íntima já gerada (para "Editar imagem"), nesta ordem:
 *  1. passo `intimate_image` mais recente: `result.images[]` guarda `act` por `asset_id` (cena principal; média/intensa e a
 *     leve quando a análise indicou o ato);
 *  2. a pose da imagem (do mesmo passo ou do `listen_plan`, para as do modo ouvir) → primeiro ato da cena (`acts` da
 *     análise `intimate_scene`) cujas poses incluem essa pose;
 *  3. imagem da cena principal sem ato nem pose: o ato principal (primeiro de `acts`, como na geração da leve).
 * Sem atos na cena (histórias antigas) ou sem nada disso: undefined (a edição segue como antes).
 */
export async function findIntimateImageAct(tx: Tx, storyId: string, image: { assetId: string; kind: string; pose?: string }): Promise<string | undefined> {
  const latest = async (kind: "intimate_scene" | "intimate_image") => {
    const [row] = await tx
      .select({ result: generation_steps.result })
      .from(generation_steps)
      .innerJoin(generation_jobs, eq(generation_jobs.id, generation_steps.job_id))
      .where(and(eq(generation_steps.kind, kind), eq(generation_steps.status, "done"), eq(generation_jobs.story_id, storyId)))
      .orderBy(desc(generation_steps.finished_at))
      .limit(1);
    return (row?.result ?? null) as Record<string, unknown> | null;
  };
  const sceneResult = await latest("intimate_scene");
  const sceneActs = Array.isArray(sceneResult?.acts) ? (sceneResult.acts as unknown[]).filter((a): a is string => typeof a === "string" && isActId(a)) : [];
  const imagesResult = image.kind === "intimate_image" ? await latest("intimate_image") : null;
  const records = (Array.isArray(imagesResult?.images) ? imagesResult.images : []) as IntimateImageRecord[];
  const record = records.find((r) => typeof r?.asset_id === "string" && r.asset_id.toLowerCase() === image.assetId.toLowerCase());
  if (typeof record?.act === "string" && isActId(record.act)) return record.act;
  const pose = image.pose ?? (typeof record?.pose === "string" ? record.pose : undefined);
  const byPose = actForPose(sceneActs, pose);
  if (byPose) return byPose;
  if (record && sceneActs.length) return sceneActs[0];
  return undefined;
}
