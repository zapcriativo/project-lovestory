import "server-only";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { generation_jobs, generation_steps } from "@/lib/db/schema";
import { storyParagraphs } from "@/lib/story-text";
import type { EditLookSource } from "@/lib/ai/edit-image";

// Lê, do que a geração com IA já gravou (generation_steps), a roupa e o lugar de cada passagem e o cenário da bíblia
// de uma história. Só leitura, como o admin (RLS). Histórias antigas/manuais ou sem rastro de geração devolvem vazio.

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/**
 * `paragraphs`: número de parágrafos do texto ATUAL (storyParagraphs). As partes só entram se somam exatamente isso (o
 * texto não foi editado depois da geração); os momentos do modo ouvir entram sempre (guardam o parágrafo em que a imagem caiu).
 */
export async function loadEditLooks(tx: Tx, storyId: string, paragraphs: number): Promise<{ setting: string | null; sources: EditLookSource[] }> {
  const jobs = await tx
    .select({ id: generation_jobs.id, bible: generation_jobs.bible })
    .from(generation_jobs)
    .where(eq(generation_jobs.story_id, storyId))
    .orderBy(asc(generation_jobs.created_at));
  if (!jobs.length) return { setting: null, sources: [] };

  let setting: string | null = null;
  for (const j of jobs) setting = str((j.bible as { setting?: unknown } | null)?.setting) ?? setting;

  const steps = await tx
    .select({ job_id: generation_steps.job_id, kind: generation_steps.kind, part_number: generation_steps.part_number, result: generation_steps.result })
    .from(generation_steps)
    .where(and(inArray(generation_steps.job_id, jobs.map((j) => j.id)), inArray(generation_steps.kind, ["part_text", "listen_images"]), eq(generation_steps.status, "done")));

  const sources: EditLookSource[] = [];

  // Partes do texto: as da geração mais recente que as tem (job_id na ordem de criação).
  const order = new Map(jobs.map((j, i) => [j.id, i]));
  const partJobs = steps.filter((s) => s.kind === "part_text" && s.part_number && s.result);
  const lastJob = Math.max(-1, ...partJobs.map((s) => order.get(s.job_id) ?? -1));
  const parts = partJobs.filter((s) => order.get(s.job_id) === lastJob).sort((a, b) => a.part_number! - b.part_number!);
  const sizes = parts.map((s) => storyParagraphs(str((s.result as { body?: unknown }).body) ?? "").length);
  if (parts.length && sizes.reduce((a, b) => a + b, 0) === paragraphs) {
    let start = 0;
    parts.forEach((s, i) => {
      const r = s.result as { image_cast?: unknown; image_outfit?: unknown; image_place?: unknown };
      const end = start + sizes[i] - 1;
      if (sizes[i] > 0 && (str(r.image_outfit) || str(r.image_place))) {
        sources.push({
          from: start,
          to: end,
          origin: "part",
          characters: Array.isArray(r.image_cast) ? r.image_cast.filter((n): n is string => typeof n === "string") : [],
          outfit: str(r.image_outfit),
          place: str(r.image_place),
        });
      }
      start = end + 1;
    });
  }

  // Momentos do modo ouvir (cada um com o parágrafo da imagem); uma geração mais nova vence a mais antiga no mesmo parágrafo.
  const listenSteps = steps.filter((s) => s.kind === "listen_images" && s.result).sort((a, b) => (order.get(a.job_id) ?? 0) - (order.get(b.job_id) ?? 0));
  const moments = new Map<string, EditLookSource>();
  for (const s of listenSteps) {
    const list = (s.result as { moments?: unknown }).moments;
    if (!Array.isArray(list)) continue;
    for (const m of list as Record<string, unknown>[]) {
      if (!m || typeof m.paragraph !== "number" || !Number.isFinite(m.paragraph)) continue;
      const intimate = m.kind === "intimate";
      const outfit = intimate ? undefined : str(m.outfit);
      const place = str(m.place);
      if (!outfit && !place) continue;
      const paragraph = Math.max(0, Math.round(m.paragraph));
      moments.set(`${paragraph}:${intimate}`, {
        from: paragraph,
        to: paragraph,
        origin: "moment",
        characters: Array.isArray(m.characters) ? m.characters.filter((n): n is string => typeof n === "string") : [],
        outfit,
        place,
        ...(intimate ? { intimate: true } : {}),
      });
    }
  }
  sources.push(...moments.values());
  return { setting, sources };
}
