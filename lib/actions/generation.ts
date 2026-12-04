"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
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
    const supabase = await createClient();
    const { data: found } = await supabase.from("characters").select("id").in("id", d.castIds);
    if ((found ?? []).length !== d.castIds.length) return { error: "Alguma personagem do elenco não existe mais." };
  }

  if (d.tagSlugs.length) {
    const supabase = await createClient();
    const { data: found } = await supabase.from("tags").select("slug").in("slug", d.tagSlugs).in("kind", [...CHOOSABLE_TAG_KINDS]);
    if ((found ?? []).length !== d.tagSlugs.length) return { error: "Alguma tag escolhida não existe." };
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
  await requireAdmin();
  const outcome = await runNextStep(z.uuid().parse(jobId));
  if (outcome.state === "advanced" || outcome.state === "done") revalidatePath("/admin", "layout");
  return outcome;
}

/** Tenta de novo o passo que falhou. A narração continua do lote em que parou. */
export async function retryGeneration(formData: FormData) {
  await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const supabase = await createClient();
  await supabase.from("generation_steps").update({ status: "pending", error: null, external_id: null }).eq("job_id", jobId).eq("status", "failed");
  await supabase.from("generation_jobs").update({ status: "running", error: null }).eq("id", jobId);
  revalidatePath(`/admin/gerar/${jobId}`);
}

/** Pula um passo que falhou (ex.: narração) e segue com o resto. Bíblia e partes do texto não podem ser puladas. */
export async function skipFailedStep(formData: FormData) {
  await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const supabase = await createClient();
  const { data: failed } = await supabase.from("generation_steps").select("kind").eq("job_id", jobId).eq("status", "failed").maybeSingle();
  if (failed && (failed.kind === "bible" || failed.kind === "part_text")) return;
  await supabase.from("generation_steps").update({ status: "skipped", finished_at: new Date().toISOString() }).eq("job_id", jobId).eq("status", "failed");
  await supabase.from("generation_jobs").update({ status: "running", error: null }).eq("id", jobId);
  revalidatePath(`/admin/gerar/${jobId}`);
}

export async function cancelGeneration(formData: FormData) {
  await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const supabase = await createClient();
  await supabase.from("generation_jobs").update({ status: "canceled" }).eq("id", jobId);
  await supabase.from("generation_steps").update({ status: "skipped" }).eq("job_id", jobId).in("status", ["pending", "waiting", "running"]);
  revalidatePath(`/admin/gerar/${jobId}`);
}
