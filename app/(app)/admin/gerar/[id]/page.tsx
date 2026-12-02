import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { cancelGeneration, retryGeneration, skipFailedStep } from "@/lib/actions/generation";
import type { GenerationSettings } from "@/lib/ai/prompts";
import { StoryCover } from "@/components/story-cover";
import { buttonStyles, cx, FormMessage, Icon } from "@/components/ui";
import { GenerationRunner } from "./runner";

export const metadata: Metadata = { title: "Geração" };
// Cada passo (capítulo, narração…) pode levar mais que o padrão em produção.
export const maxDuration = 300;

const kindLabel = {
  bible: "Bíblia da história (título, personagens, roteiro)",
  cover: "Capa",
  chapter_text: "Texto",
  chapter_image: "Imagem",
  narration: "Narração",
  ambient: "Som ambiente",
} as const;

const statusIcon = {
  pending: "·",
  running: "…",
  waiting: "⏳",
  done: "✓",
  failed: "✕",
  skipped: "–",
} as const;

export default async function GenerationPage({ params }: PageProps<"/admin/gerar/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const supabase = await createClient();
  const [{ data: job }, { data: steps }] = await Promise.all([
    supabase.from("generation_jobs").select("*, stories(id, slug, title, tagline, cover_path, cover_alt, status)").eq("id", id).maybeSingle(),
    supabase.from("generation_steps").select("*").eq("job_id", id).order("position"),
  ]);
  if (!job) notFound();

  const story = job.stories as unknown as { id: string; slug: string; title: string; tagline: string | null; cover_path: string | null; cover_alt: string | null; status: string } | null;
  const settings = job.settings as unknown as GenerationSettings;
  const all = steps ?? [];
  const finished = all.filter((s) => s.status === "done" || s.status === "skipped").length;
  const failed = all.find((s) => s.status === "failed");
  const canSkip = failed && failed.kind !== "bible" && failed.kind !== "chapter_text";

  return (
    <div className="space-y-8">
      <Link href="/admin/gerar" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Gerar com IA
      </Link>

      <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
        {story && <StoryCover story={story} sizes="220px" className="w-full max-w-[220px] ring-1 ring-line" />}
        <div className="space-y-4">
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] text-rose">RASCUNHO GERADO POR IA</p>
            <h1 className="font-serif text-3xl text-cream">{story?.title ?? "Gerando…"}</h1>
            {story?.tagline && <p className="mt-1 text-muted">{story.tagline}</p>}
          </div>
          <p className="text-sm text-muted">
            <strong className="text-cream">Tema:</strong> {job.theme}
          </p>
          <p className="text-xs text-muted">
            {settings.chapters} capítulos · ~{settings.wordsPerChapter} palavras · {settings.tier === "premium" ? "Premium" : "Grátis"} · intensidade{" "}
            {settings.intensity} · texto: <code>{settings.textModel ?? "padrão"}</code> · custo de texto registrado: US${" "}
            {Number(job.cost_usd).toFixed(3)}
          </p>

          <div className="space-y-1.5">
            <div className="flex justify-between text-sm">
              <span className="text-cream">
                {finished} de {all.length} etapas
              </span>
              <span className="text-muted">{Math.round((finished / Math.max(1, all.length)) * 100)}%</span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-wine-soft">
              <div className="h-full rounded-full bg-rose transition-[width]" style={{ width: `${(finished / Math.max(1, all.length)) * 100}%` }} />
            </div>
          </div>

          {job.status === "running" && <GenerationRunner jobId={job.id} />}
          {job.status === "failed" && (
            <div className="space-y-3">
              <FormMessage error={job.error ?? "A geração parou com erro."} />
              <div className="flex flex-wrap gap-2">
                <form action={retryGeneration}>
                  <input type="hidden" name="job_id" value={job.id} />
                  <button type="submit" className={buttonStyles.primary}>
                    Tentar de novo
                  </button>
                </form>
                {canSkip && (
                  <form action={skipFailedStep}>
                    <input type="hidden" name="job_id" value={job.id} />
                    <button type="submit" className={buttonStyles.outline}>
                      Pular esta etapa e continuar
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
          {job.status === "done" && story && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm">
              <p className="flex-1 text-cream">Pronta! Revise os capítulos, defina a estreia, agende a temporada e mude o status para Publicada.</p>
              <Link href={`/admin/historias/${story.id}`} className={buttonStyles.primary}>
                Revisar e publicar
              </Link>
            </div>
          )}
          {job.status === "canceled" && <FormMessage error="Geração cancelada. O que já foi gerado ficou no rascunho." />}
          {job.status === "running" && (
            <form action={cancelGeneration}>
              <input type="hidden" name="job_id" value={job.id} />
              <button type="submit" className="text-xs text-muted hover:text-rose">
                Cancelar geração
              </button>
            </form>
          )}
        </div>
      </div>

      <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60">
        {all.map((s) => (
          <li key={s.id} className={cx("flex items-start gap-3 px-4 py-2.5 text-sm", s.status === "running" && "bg-wine")}>
            <span
              className={cx(
                "w-5 text-center",
                s.status === "done" ? "text-rose" : s.status === "failed" ? "text-amber" : "text-muted",
                s.status === "running" && "animate-pulse text-cream",
              )}
            >
              {statusIcon[s.status]}
            </span>
            <span className="flex-1">
              <span className={s.status === "done" ? "text-cream" : "text-muted"}>
                {s.chapter_number ? `Cap. ${s.chapter_number} · ` : ""}
                {kindLabel[s.kind]}
              </span>
              {s.status === "waiting" && <span className="ml-2 text-xs text-muted">na fila da Venice</span>}
              {s.error && <span className="block text-xs text-amber">{s.error}</span>}
            </span>
            {s.status === "done" && s.chapter_number && s.kind === "chapter_text" && story && (
              <Link href={`/admin/historias/${story.id}/capitulos/${s.chapter_number}`} className="text-xs text-rose hover:underline">
                ver
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
