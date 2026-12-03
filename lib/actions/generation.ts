"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { isAllowedTextModel } from "@/lib/ai/models";
import { MAX_MINUTES, MIN_MINUTES, planParts } from "@/lib/ai/length";
import { createGenerationJob, runNextStep, type StepOutcome } from "@/lib/ai/pipeline";
import type { FormState } from "@/lib/actions/auth";

const startSchema = z.object({
  theme: z.string().trim().min(10, "Descreva o tema com pelo menos 10 caracteres.").max(500),
  context: z.string().trim().max(4000).optional().default(""),
  /** Duração alvo da narração em minutos (o texto sai com ~150 palavras por minuto). */
  minutes: z.coerce
    .number()
    .int("Duração em minutos inteiros.")
    .min(MIN_MINUTES, `Duração mínima: ${MIN_MINUTES} minutos.`)
    .max(MAX_MINUTES, `Duração máxima: ${MAX_MINUTES} minutos.`),
  intensity: z.enum(["leve", "media", "intensa"]),
  images: z.literal("on").optional(),
  narration: z.literal("on").optional(),
  ambient: z.literal("on").optional(),
  text_model: z.string().trim().optional(),
  /** Personagens já cadastradas que voltam nesta história (campo repetido `cast_ids` no formulário). */
  castIds: z.array(z.uuid()).max(4, "Escolha no máximo 4 personagens do elenco.").default([]),
});

/**
 * Formulário do gerador. Campos: theme, context, minutes (3–60), intensity (leve|media|intensa),
 * images/narration/ambient ("on"), text_model, cast_ids (repetido). Sucesso: redireciona para /admin/gerar/<jobId>.
 */
export async function startGeneration(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY no .env.local para gerar com IA." };
  const parsed = startSchema.safeParse({ ...Object.fromEntries(formData), castIds: [...new Set(formData.getAll("cast_ids").map(String).filter(Boolean))] });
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

  const length = planParts(d.minutes);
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
