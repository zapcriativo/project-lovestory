"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { characters, generation_jobs, generation_steps, tags } from "@/lib/db/schema";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { isAllowedTextModel } from "@/lib/ai/models";
import { planParts } from "@/lib/ai/length";
import { startGenerationSchema as startSchema } from "@/lib/ai/generation-form";
import { CHOOSABLE_TAG_KINDS } from "@/lib/ai/tags";
import { createGenerationJob, runNextStep, type StepOutcome } from "@/lib/ai/pipeline";
import type { FormState } from "@/lib/actions/auth";

/**
 * Formulário do gerador. Campos: theme, context, minutes (3 a maxMinutesFor(intensity): 60 na leve/média,
 * 10 na intensa), intensity (leve|media|intensa),
 * images/narration/ambient ("on"), text_model, cast_ids (repetido), tag_slugs (repetido; tags de representação/estilo). Sucesso: redireciona para /admin/gerar/<jobId>.
 */
export async function startGeneration(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY no .env.local para gerar com IA." };
  const parsed = startSchema.safeParse({ ...Object.fromEntries(formData), castIds: [...new Set(formData.getAll("cast_ids").map(String).filter(Boolean))], tagSlugs: [...new Set(formData.getAll("tag_slugs").map(String).filter(Boolean))] });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const d = parsed.data;
  const envModel = veniceModels.text();
  const textModel = d.text_model || envModel;
  if (!isAllowedTextModel(textModel, envModel)) return { error: "Modelo de texto inválido." };

  if (d.castIds.length) {
    const found = await withViewer(viewer.id, (tx) => tx.select({ id: characters.id }).from(characters).where(inArray(characters.id, d.castIds)));
    if (found.length !== d.castIds.length) return { error: "Alguma personagem do elenco não existe mais." };
  }

  if (d.tagSlugs.length) {
    const found = await withViewer(viewer.id, (tx) =>
      tx.select({ slug: tags.slug }).from(tags).where(and(inArray(tags.slug, d.tagSlugs), inArray(tags.kind, [...CHOOSABLE_TAG_KINDS]))),
    );
    if (found.length !== d.tagSlugs.length) return { error: "Alguma tag escolhida não existe." };
  }

  const length = planParts(d.minutes, d.intensity);
  let jobId: string;
  try {
    ({ jobId } = await createGenerationJob({
      theme: d.theme,
      context: d.context,
      userId: viewer.id,
      settings: {
        targetMinutes: length.minutes,
        parts: length.parts,
        wordsPerPart: length.wordsPerPart,
        intensity: d.intensity,
        images: d.images === "on",
        narration: d.narration === "on",
        ambient: d.ambient === "on",
        textModel,
        castIds: d.castIds,
        ...(d.tagSlugs.length ? { tagSlugs: d.tagSlugs } : {}),
      },
    }));
  } catch {
    return { error: "Não foi possível iniciar a geração." };
  }
  redirect(`/admin/gerar/${jobId}`);
}

/** Chamado em loop pela página da geração: executa um passo (ou um lote da narração) por vez. */
export async function runGenerationStep(jobId: string): Promise<StepOutcome> {
  const viewer = await requireAdmin();
  const outcome = await runNextStep(z.uuid().parse(jobId), viewer.id);
  if (outcome.state === "advanced" || outcome.state === "done") revalidatePath("/admin", "layout");
  return outcome;
}

/** Tenta de novo o passo que falhou. A narração continua do lote em que parou. */
export async function retryGeneration(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  await withViewer(viewer.id, async (tx) => {
    await tx
      .update(generation_steps)
      .set({ status: "pending", error: null, external_id: null })
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")));
    await tx.update(generation_jobs).set({ status: "running", error: null }).where(eq(generation_jobs.id, jobId));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}

/** Pula um passo que falhou (ex.: narração) e segue com o resto. Bíblia e partes do texto não podem ser puladas. */
export async function skipFailedStep(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  await withViewer(viewer.id, async (tx) => {
    const [failed] = await tx
      .select({ kind: generation_steps.kind })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")))
      .limit(1);
    if (failed && (failed.kind === "bible" || failed.kind === "part_text")) return;
    await tx
      .update(generation_steps)
      .set({ status: "skipped", finished_at: new Date().toISOString() })
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")));
    await tx.update(generation_jobs).set({ status: "running", error: null }).where(eq(generation_jobs.id, jobId));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}

export async function cancelGeneration(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  await withViewer(viewer.id, async (tx) => {
    await tx.update(generation_jobs).set({ status: "canceled" }).where(eq(generation_jobs.id, jobId));
    await tx
      .update(generation_steps)
      .set({ status: "skipped" })
      .where(and(eq(generation_steps.job_id, jobId), inArray(generation_steps.status, ["pending", "waiting", "running"])));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}
