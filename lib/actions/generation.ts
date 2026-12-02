"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { isAllowedTextModel } from "@/lib/ai/models";
import { createGenerationJob, runNextStep, type StepOutcome } from "@/lib/ai/pipeline";
import type { FormState } from "@/lib/actions/auth";

const startSchema = z.object({
  theme: z.string().trim().min(10, "Descreva o tema com pelo menos 10 caracteres.").max(500),
  context: z.string().trim().max(4000).optional().default(""),
  chapters: z.coerce.number().int().min(1).max(12),
  tier: z.enum(["free", "premium"]),
  intensity: z.enum(["leve", "media", "intensa"]),
  words: z.coerce.number().int().min(400).max(2000),
  images: z.literal("on").optional(),
  narration: z.literal("on").optional(),
  ambient: z.literal("on").optional(),
  text_model: z.string().trim().optional(),
});

export async function startGeneration(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY no .env.local para gerar com IA." };
  const parsed = startSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const d = parsed.data;
  const envModel = veniceModels.text();
  const textModel = d.text_model || envModel;
  if (!isAllowedTextModel(textModel, envModel)) return { error: "Modelo de texto inválido." };

  let jobId: string;
  try {
    ({ jobId } = await createGenerationJob({
      theme: d.theme,
      context: d.context,
      userId: viewer.id,
      settings: {
        chapters: d.chapters,
        tier: d.tier,
        intensity: d.intensity,
        wordsPerChapter: d.words,
        images: d.images === "on",
        narration: d.narration === "on",
        ambient: d.ambient === "on",
        textModel,
      },
    }));
  } catch {
    return { error: "Não foi possível iniciar a geração." };
  }
  redirect(`/admin/gerar/${jobId}`);
}

/** Chamado em loop pela página da geração: executa um passo por vez. */
export async function runGenerationStep(jobId: string): Promise<StepOutcome> {
  await requireAdmin();
  const outcome = await runNextStep(z.uuid().parse(jobId));
  if (outcome.state === "advanced" || outcome.state === "done") revalidatePath("/admin", "layout");
  return outcome;
}

export async function retryGeneration(formData: FormData) {
  await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const supabase = await createClient();
  await supabase.from("generation_steps").update({ status: "pending", error: null, external_id: null }).eq("job_id", jobId).eq("status", "failed");
  await supabase.from("generation_jobs").update({ status: "running", error: null }).eq("id", jobId);
  revalidatePath(`/admin/gerar/${jobId}`);
}

/** Pula um passo que falhou (ex.: narração) e segue com o resto. */
export async function skipFailedStep(formData: FormData) {
  await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const supabase = await createClient();
  const { data: failed } = await supabase.from("generation_steps").select("kind").eq("job_id", jobId).eq("status", "failed").maybeSingle();
  // Bíblia e texto são a base de tudo; não dá para pular.
  if (failed && (failed.kind === "bible" || failed.kind === "chapter_text")) return;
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
