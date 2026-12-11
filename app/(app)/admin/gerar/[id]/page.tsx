import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getGenerationJob, getLanguages } from "@/lib/data";
import { cancelGeneration, retryGeneration, saveAndContinueListenImages, skipFailedStep } from "@/lib/actions/generation";
import type { GenerationSettings } from "@/lib/ai/prompts";
import { listenTotalsText } from "@/lib/ai/listen";
import { StoryCover } from "@/components/story-cover";
import { Badge, buttonStyles, cx, FormMessage, Icon } from "@/components/ui";
import { GenerationRunner } from "./runner";

export const metadata: Metadata = { title: "Geração" };
// Cada passo (parte do texto, lote da narração…) pode levar mais que o padrão em produção.
export const maxDuration = 300;

// chapter_text/chapter_image/outline: passos do modelo antigo (capítulos), só aparecem em gerações antigas.
const kindLabel = {
  bible: "Bíblia da história (título, personagens, roteiro)",
  outline: "Roteiro (modelo antigo)",
  avatars: "Avatares das personagens",
  cover: "Capa",
  part_text: "Texto",
  scene_image: "Imagem de cena",
  intimate_scene: "Cena íntima (análise)",
  intimate_image: "Imagens íntimas do casal",
  chapter_text: "Texto (modelo antigo)",
  chapter_image: "Imagem (modelo antigo)",
  narration: "Narração",
  ambient_plan: "Análise do ambiente",
  ambient: "Som ambiente por trecho",
  music: "Música da cena",
  listen_images: "Imagens do modo ouvir",
  translate_text: "Traduzir texto",
  translate_meta: "Traduzir título e sinopse",
} as const;

/** Rótulo do passo; os de tradução e a narração de uma tradução levam o nome do idioma ("Traduzir texto (English)"). */
function stepLabel(kind: keyof typeof kindLabel, language: string | null | undefined, names: Map<string, string>): string {
  if (!language) return kindLabel[kind];
  const name = names.get(language) ?? language;
  if (kind === "translate_text") return `Traduzir texto (${name})`;
  if (kind === "translate_meta") return `Traduzir título e sinopse (${name})`;
  if (kind === "narration") return `Narração em ${name}`;
  return kindLabel[kind];
}

/** Progresso do passo de tradução do texto em andamento: result = { translated, chunksDone, chunksTotal, retries }. */
function translateProgress(result: unknown): { done: number; total: number; retries: number } | null {
  const r = result as { chunksDone?: unknown; chunksTotal?: unknown; retries?: unknown } | null;
  if (!r || typeof r.chunksDone !== "number" || typeof r.chunksTotal !== "number" || r.chunksTotal <= 0) return null;
  return { done: r.chunksDone, total: r.chunksTotal, retries: typeof r.retries === "number" ? r.retries : 0 };
}

const statusIcon = {
  pending: "·",
  running: "…",
  waiting: "⏳",
  done: "✓",
  failed: "✕",
  skipped: "–",
} as const;

function isSkippedResult(result: unknown) {
  return typeof (result as { skipped?: unknown } | null)?.skipped === "string";
}

/** Detalhe curto do resultado de um passo concluído: motivo de pular (ex.: sem cena íntima) e efeitos na narração. */
function stepNote(kind: string, result: unknown, intensity: GenerationSettings["intensity"] | undefined): string | null {
  const r = result as { skipped?: unknown; effects?: unknown; images?: unknown; count?: unknown; failed?: unknown; partial?: unknown; inText?: unknown; listen?: unknown } | null;
  if (!r) return null;
  if (typeof r.skipped === "string" && r.skipped) return r.skipped;
  if (kind === "ambient_plan") return ambientPlanNote(result);
  if (kind === "ambient") return ambientDoneNote(result);
  if (kind === "listen_images" && (r as { regenerated?: unknown }).regenerated === true) {
    // "Refazer todas": o resultado não tem `count` (não são imagens novas), só redone/total/failed.
    const g = result as { redone?: unknown; total?: unknown; failed?: unknown };
    const redone = typeof g.redone === "number" ? g.redone : 0;
    const total = typeof g.total === "number" ? g.total : redone;
    const missing = typeof g.failed === "number" ? g.failed : 0;
    const base = `${redone} ${redone === 1 ? "imagem refeita" : "imagens refeitas"}${total !== redone ? ` de ${total}` : ""}`;
    return missing > 0 ? `${base}; ${missing === 1 ? "1 falhou e continua" : `${missing} falharam e continuam`} como estava${missing === 1 ? "" : "m"}.` : `${base}.`;
  }
  if (kind === "listen_images" && typeof r.count === "number") {
    const missing = typeof r.failed === "number" ? r.failed : 0;
    // Total no modo ouvir (o mesmo número do painel da história): cena e íntimas do texto + extras. Resultado antigo não tem.
    const totals = typeof r.inText === "number" && typeof r.listen === "number" ? ` Agora: ${listenTotalsText({ inText: r.inText, listen: r.listen })}.` : "";
    const fresh = `${r.count} ${r.count === 1 ? "imagem nova" : "imagens novas"}`;
    // Salvou só as prontas (salvar e continuar ou pular depois de uma falha): diz o que faltou e como completar.
    if (r.partial === true && missing > 0) {
      const total = r.count + missing;
      return `${r.count === 1 ? "Salva" : "Salvas"} ${r.count} de ${total} ${total === 1 ? "imagem nova" : "imagens novas"}; ${missing === 1 ? "faltou 1" : `faltaram ${missing}`} (dá para gerar mais depois em "Gerar mais imagens" na história).${totals}`;
    }
    const sum = result as { intimateByFallback?: unknown; sceneByFallback?: unknown };
    const qwen = (typeof sum.intimateByFallback === "number" ? sum.intimateByFallback : 0) + (typeof sum.sceneByFallback === "number" ? sum.sceneByFallback : 0);
    const redone = qwen > 0 ? ` ${qwen === 1 ? "1 imagem refeita" : `${qwen} imagens refeitas`} no Qwen (borrada, bloqueada ou com erro no primeiro modelo).` : "";
    return `${fresh} ${r.count === 1 ? "salva" : "salvas"}.${totals}${redone}`;
  }
  if (kind === "intimate_image" && Array.isArray(r.images) && r.images.length > 0) {
    const base = r.images.length === 1 ? "1 imagem gerada" : `${r.images.length} imagens geradas`;
    const redone = qwenRedoneText(
      (r.images as { fallbackReason?: unknown }[]).map((i) => i?.fallbackReason),
    );
    return redone ? `${base}. ${redone}` : base;
  }
  if (kind === "narration" && typeof r.effects === "number" && r.effects > 0) {
    // Leve e média: só suspiros e respiração; gemidos ficam para a intensa.
    const what = intensity === "intensa" ? "suspiros, respiração e gemidos" : "suspiros e respiração";
    return `${r.effects} ${r.effects === 1 ? "efeito" : "efeitos"} (${what}) nos trechos íntimos`;
  }
  return null;
}

const QWEN_REASON: Record<string, string> = { blurred: "borrada", blocked: "bloqueada", error: "erro" };

/** "Imagem refeita no Qwen: bloqueada" a partir dos `fallbackReason` das imagens (só borrada/bloqueada/erro contam). */
function qwenRedoneText(reasons: unknown[]): string | null {
  const labels = reasons.filter((x): x is string => typeof x === "string" && x in QWEN_REASON).map((x) => QWEN_REASON[x]);
  if (!labels.length) return null;
  const uniq = [...new Set(labels)].join("/");
  return `${labels.length === 1 ? "Imagem refeita" : `${labels.length} imagens refeitas`} no Qwen: ${uniq}.`;
}

const trechos = (n: number) => `${n} ${n === 1 ? "trecho" : "trechos"}`;
const faixas = (n: number) => `${n} ${n === 1 ? "faixa" : "faixas"}`;

/** Resumo da análise do ambiente: result = { segments[{label}], fallback, paragraphs, aiError? } → "3 trechos: Bar, Rua, Quarto". */
function ambientPlanNote(result: unknown): string | null {
  const r = result as { segments?: unknown; fallback?: unknown; aiError?: unknown } | null;
  const labels = Array.isArray(r?.segments) ? (r.segments as { label?: unknown }[]).flatMap((s) => (typeof s?.label === "string" && s.label ? [s.label] : [])) : [];
  if (!labels.length) return null;
  const list = `${trechos(labels.length)}: ${labels.join(", ")}.`;
  // Análise falhou ou veio inválida: um trecho só, com o prompt do cenário (nada quebra, mas o som não acompanha a história).
  if (r?.fallback === true) {
    return `A análise não deu certo${typeof r.aiError === "string" && r.aiError ? ` (${r.aiError})` : ""}: segue com ${trechos(labels.length)} só, com o som do cenário geral. ${list}`;
  }
  return list;
}

/** Resultado final do passo ambient: result = { tracks[{label}], seconds, count } → "3 faixas de ~20s: Bar, Rua, Quarto". */
function ambientDoneNote(result: unknown): string | null {
  const r = result as { tracks?: unknown; count?: unknown; seconds?: unknown } | null;
  const labels = Array.isArray(r?.tracks) ? (r.tracks as { label?: unknown }[]).flatMap((t) => (typeof t?.label === "string" && t.label ? [t.label] : [])) : [];
  const count = typeof r?.count === "number" ? r.count : labels.length;
  if (!count) return null;
  const secs = typeof r?.seconds === "number" ? ` de ~${r.seconds}s` : "";
  return `${faixas(count)}${secs}${labels.length ? `: ${labels.join(", ")}` : ""}.`;
}

/** Som ambiente em andamento (fila da Venice): result = { tracks[{ path? }] } → faixas já salvas de N. */
function ambientProgress(result: unknown) {
  const p = result as { tracks?: unknown } | null;
  if (!p || !Array.isArray(p.tracks) || p.tracks.length === 0) return null;
  const done = (p.tracks as { path?: unknown }[]).filter((t) => typeof t?.path === "string" && t.path).length;
  return { done, total: p.tracks.length };
}

/**
 * Imagens do modo ouvir de um passo em andamento ou que falhou: result = { moments[], generated{} } → "X de N".
 * Passo concluído guarda outro formato ({ count, … }), então volta null.
 */
function listenImagesProgress(result: unknown) {
  const p = result as { moments?: unknown; generated?: unknown } | null;
  if (!p || !Array.isArray(p.moments) || p.moments.length === 0) return null;
  const done = p.generated && typeof p.generated === "object" ? Object.keys(p.generated).length : 0;
  const total = p.moments.length;
  return { done, total, missing: Math.max(0, total - done) };
}

type ListenModels = { image?: string; sceneImage?: string; intimateEdit?: string; intimateImage?: string };

/** Modelos que o job de imagens do modo ouvir usa de fato (cena e íntimas); `image` é só o padrão de capa e avatar. */
function listenModelsText(m: ListenModels | undefined) {
  if (!m) return "padrão";
  const parts = [m.sceneImage && `cena: ${m.sceneImage}`, m.intimateEdit && `íntima: ${m.intimateEdit}`, m.intimateImage && `íntima do zero: ${m.intimateImage}`].filter(Boolean);
  return parts.length ? parts.join(" · ") : (m.image ?? "padrão");
}

export default async function GenerationPage({ params }: PageProps<"/admin/gerar/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();

  const [found, langRows] = await Promise.all([getGenerationJob(id), getLanguages().catch(() => [])]);
  const languageNames = new Map(langRows.map((l) => [l.code, l.name]));
  if (!found) notFound();
  const { job, steps, castLinks } = found;

  // Elenco da história gerada: existentes (existing_slug) e novas (nascem como rascunho, para revisar).
  const bibleCast = ((job.bible as { characters?: { existing_slug?: string | null }[] } | null)?.characters ?? []);
  const existingSlugs = new Set(bibleCast.flatMap((c) => (c.existing_slug ? [c.existing_slug] : [])));
  const cast = (castLinks ?? []).flatMap((l) => {
    const c = l.characters as unknown as { id: string; name: string; slug: string; status: "draft" | "published"; kind: string } | null;
    return c ? [{ ...c, role: l.role, isNew: !existingSlugs.has(c.slug) && c.status === "draft" }] : [];
  });

  const story = job.stories as unknown as { id: string; slug: string; title: string; tagline: string | null; cover_path: string | null; cover_alt: string | null; status: string } | null;
  // `models` é gravado junto com as configurações na criação do job (lib/ai/pipeline.ts).
  const settings = job.settings as unknown as GenerationSettings & { models?: { tts?: string; text?: string; sfx?: string; music?: string } };
  // Gerações de uma etapa só sobre uma história pronta (renarrar / som ambiente / música da cena): sem rascunho a revisar.
  const singleStep = settings.translationOnly ? "translation" : settings.narrationOnly ? "narration" : settings.ambientOnly ? "ambient" : settings.musicOnly ? "music" : (settings as { listenImagesOnly?: boolean }).listenImagesOnly ? "listen" : null;
  // Som ambiente e música voltam para a própria seção na página da história.
  const backAnchor = singleStep === "translation" ? "#idiomas" : singleStep === "ambient" ? "#ambiente" : singleStep === "music" ? "#musica" : singleStep === "listen" ? "#imagens" : "";
  const all = steps ?? [];
  const finished = all.filter((s) => s.status === "done" || s.status === "skipped").length;
  const failed = all.find((s) => s.status === "failed");
  const canSkip = failed && failed.kind !== "bible" && failed.kind !== "part_text";
  // Imagens do modo ouvir que falharam com algumas já prontas: dá para salvar as prontas e seguir.
  const failedListen = failed?.kind === "listen_images" ? listenImagesProgress(failed.result) : null;
  const canSaveListen = Boolean(failedListen && failedListen.done > 0);
  // Narração em andamento: result = { done, plan[] } → "N de M trechos".
  const narrationProgress = (r: unknown) => {
    const p = r as { done?: number; plan?: unknown[] } | null;
    return p && typeof p.done === "number" && Array.isArray(p.plan) && p.plan.length ? { done: p.done, total: p.plan.length } : null;
  };

  return (
    <div className="space-y-8">
      <Link href="/admin/gerar" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> Gerar com IA
      </Link>

      <div className="grid gap-8 lg:grid-cols-[220px_1fr]">
        {story && <StoryCover story={story} sizes="220px" className="w-full max-w-[220px] ring-1 ring-line" />}
        <div className="space-y-4">
          <div>
            <p className="text-xs font-semibold tracking-[0.2em] text-rose">{singleStep === "translation" ? "TRADUÇÃO" : singleStep === "narration" ? "NOVA NARRAÇÃO" : singleStep === "ambient" ? "SOM AMBIENTE" : singleStep === "music" ? "MÚSICA DA CENA" : singleStep === "listen" ? "IMAGENS DO MODO OUVIR" : "RASCUNHO GERADO POR IA"}</p>
            <h1 className="font-serif text-3xl text-cream">{story?.title ?? "Gerando…"}</h1>
            {story?.tagline && <p className="mt-1 text-muted">{story.tagline}</p>}
          </div>
          <p className="text-sm text-muted">
            <strong className="text-cream">Tema:</strong> {job.theme}
          </p>
          {singleStep === "translation" ? (
            <p className="text-xs text-muted">
              Só tradução{(settings.translateTo ?? []).length ? ` para ${(settings.translateTo ?? []).map((c) => languageNames.get(c) ?? c).join(", ")}` : ""} · o original não muda · custo registrado:{" "}
              <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          ) : singleStep === "ambient" ? (
            <p className="text-xs text-muted">
              Só som ambiente por trecho (análise do texto + uma faixa por trecho) · modelo: <code>{settings.models?.sfx ?? "padrão"}</code> · custo registrado:{" "}
              <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          ) : singleStep === "listen" ? (
            <p className="text-xs text-muted">
              Só imagens do modo ouvir · modelos: <code>{listenModelsText(settings.models as ListenModels | undefined)}</code> · custo registrado:{" "}
              <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          ) : singleStep === "music" ? (
            <p className="text-xs text-muted">
              Só música da cena · modelo: <code>{settings.models?.music ?? "padrão"}</code> · custo registrado:{" "}
              <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          ) : settings.narrationOnly ? (
            // Renarrar: não há passo de texto, então o que importa é o modelo de voz.
            <p className="text-xs text-muted">
              Só narração · voz: <code>{settings.models?.tts ?? "padrão"}</code> · custo registrado: <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          ) : (
            <p className="text-xs text-muted">
              {settings.targetMinutes
                ? `~${settings.targetMinutes} min · ~${(settings.parts * settings.wordsPerPart).toLocaleString("pt-BR")} palavras${settings.parts > 1 ? ` em ${settings.parts} etapas` : ""}`
                : "Geração antiga"}{" "}
              · intensidade {settings.intensity} · texto: <code>{settings.textModel ?? "padrão"}</code> · custo de texto registrado:{" "}
              <span className="whitespace-nowrap">US$ {Number(job.cost_usd).toFixed(3)}</span>
            </p>
          )}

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

          {cast.length > 0 && (
            <div className="space-y-2">
              <p className="text-xs font-semibold tracking-widest text-muted">ELENCO</p>
              <ul className="flex flex-wrap gap-2">
                {cast.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/admin/personagens/${c.id}`}
                      className="inline-flex min-h-9 items-center gap-2 rounded-full border border-line px-3 py-1 text-sm text-cream hover:border-rose/70"
                    >
                      {c.name}
                      {c.isNew && <Badge tone="amber">Nova · revisar</Badge>}
                      {!c.isNew && c.status === "draft" && <Badge>Rascunho</Badge>}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {job.status === "running" && <GenerationRunner jobId={job.id} />}
          {job.status === "failed" && (
            <div className="space-y-3">
              <FormMessage error={job.error ?? "A geração parou com erro."} />
              {failedListen && (
                <p role="status" className="text-sm text-cream">
                  <strong>
                    {failedListen.done} de {failedListen.total} {failedListen.total === 1 ? "imagem pronta" : "imagens prontas"}
                  </strong>{" "}
                  · {failedListen.missing} faltando
                  {canSaveListen
                    ? ". As prontas ficam guardadas: dá para salvar e continuar, ou tentar de novo só as que faltam."
                    : ". Nenhuma ficou pronta ainda."}
                </p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
                {canSaveListen && (
                  <form action={saveAndContinueListenImages}>
                    <input type="hidden" name="job_id" value={job.id} />
                    {failed && <input type="hidden" name="step_id" value={failed.id} />}
                    <button type="submit" className={cx(buttonStyles.primary, "w-full sm:w-auto")}>
                      Salvar as prontas e continuar
                    </button>
                  </form>
                )}
                <form action={retryGeneration}>
                  <input type="hidden" name="job_id" value={job.id} />
                  <button type="submit" className={cx(canSaveListen ? buttonStyles.outline : buttonStyles.primary, "w-full sm:w-auto")}>
                    Tentar de novo
                  </button>
                </form>
                {canSkip && (
                  <form action={skipFailedStep}>
                    <input type="hidden" name="job_id" value={job.id} />
                    <button type="submit" className={cx(canSaveListen ? buttonStyles.ghost : buttonStyles.outline, "w-full sm:w-auto")}>
                      Pular esta etapa e continuar
                    </button>
                  </form>
                )}
              </div>
              {canSaveListen && canSkip && (
                <p className="text-xs text-muted">
                  Ao pular, as imagens prontas também são salvas; só as que faltam ficam de fora.
                </p>
              )}
            </div>
          )}
          {job.status === "done" && story && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-rose/40 bg-rose/10 px-4 py-3 text-sm">
              <p className="min-w-48 flex-1 text-cream">
                {singleStep === "translation"
                  ? "Tradução pronta. O texto e a narração (se pedida) já ficam disponíveis no idioma; revise o texto traduzido na página da história."
                  : singleStep === "narration"
                  ? "Narração nova pronta e já no ar no lugar da antiga."
                  : singleStep === "ambient"
                    ? "Som ambiente por trecho pronto e já no ar: a faixa muda conforme a história avança, para quem tem acesso completo."
                    : singleStep === "music"
                      ? "Música da cena pronta e já no ar: toca na cena principal para quem tem acesso completo."
                      : singleStep === "listen"
                        ? "Imagens do modo ouvir prontas: já passam junto com a narração para quem tem acesso completo."
                        : "Pronta! Revise o texto, confira as vozes das personagens e agende o lançamento."}
              </p>
              <div className="flex flex-wrap gap-2">
                {!singleStep && (
                  <Link href={`/admin/historias/${story.id}/texto`} className={buttonStyles.outline}>
                    Revisar texto
                  </Link>
                )}
                {singleStep !== "ambient" && singleStep !== "music" && singleStep !== "listen" && (
                  <Link href={`/admin/historias/${story.id}#vozes`} className={buttonStyles.outline}>
                    Vozes
                  </Link>
                )}
                <Link href={`/admin/historias/${story.id}${backAnchor}`} className={buttonStyles.primary}>
                  {singleStep ? "Voltar para a história" : "Revisar e publicar"}
                </Link>
              </div>
            </div>
          )}
          {job.status === "canceled" && <FormMessage error={singleStep ? "Geração cancelada. A história continua como estava." : "Geração cancelada. O que já foi gerado ficou no rascunho."} />}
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
                s.status === "done" && !isSkippedResult(s.result) ? "text-rose" : s.status === "failed" ? "text-amber" : "text-muted",
                s.status === "running" && "animate-pulse text-cream",
              )}
            >
              {/* Passo concluído sem gerar nada (ex.: história sem cena íntima) aparece como pulado. */}
              {statusIcon[s.status === "done" && isSkippedResult(s.result) ? "skipped" : s.status]}
            </span>
            <span className="flex-1">
              <span className={s.status === "done" ? "text-cream" : "text-muted"}>
                {stepLabel(s.kind, s.language, languageNames)}
                {s.part_number && settings.parts > 1 && s.kind === "part_text" ? ` · etapa ${s.part_number} de ${settings.parts}` : ""}
              </span>
              {s.kind === "narration" && s.status !== "done" && s.status !== "skipped" && (() => {
                const p = narrationProgress(s.result);
                if (!p) return null;
                return (
                  <span className="mt-1.5 block max-w-xs space-y-1">
                    <span className="block text-xs text-cream">
                      {p.done} de {p.total} trechos
                    </span>
                    <span
                      className="block h-1.5 overflow-hidden rounded-full bg-wine-soft"
                      role="progressbar"
                      aria-valuenow={p.done}
                      aria-valuemin={0}
                      aria-valuemax={p.total}
                      aria-label="Trechos narrados"
                    >
                      <span className="block h-full rounded-full bg-rose transition-[width]" style={{ width: `${(p.done / p.total) * 100}%` }} />
                    </span>
                  </span>
                );
              })()}
              {s.kind === "ambient" && s.status !== "done" && s.status !== "skipped" && (() => {
                const p = ambientProgress(s.result);
                if (!p) return null;
                return (
                  <span className="mt-1 block text-xs text-cream">
                    {p.done} de {faixas(p.total)} {p.done === 1 ? "pronta" : "prontas"}
                  </span>
                );
              })()}
              {s.kind === "listen_images" && s.status !== "done" && s.status !== "skipped" && (() => {
                const p = listenImagesProgress(s.result);
                if (!p) return null;
                return (
                  <span className="mt-1.5 block max-w-xs space-y-1">
                    <span className="block text-xs text-cream">
                      {p.done} de {p.total} {p.total === 1 ? "imagem" : "imagens"}
                    </span>
                    <span
                      className="block h-1.5 overflow-hidden rounded-full bg-wine-soft"
                      role="progressbar"
                      aria-valuenow={p.done}
                      aria-valuemin={0}
                      aria-valuemax={p.total}
                      aria-label="Imagens do modo ouvir geradas"
                    >
                      <span className="block h-full rounded-full bg-rose transition-[width]" style={{ width: `${(p.done / p.total) * 100}%` }} />
                    </span>
                  </span>
                );
              })()}
              {s.kind === "translate_text" && s.status !== "done" && s.status !== "skipped" && (() => {
                const p = translateProgress(s.result);
                if (!p) return null;
                return (
                  <span className="mt-1.5 block max-w-xs space-y-1">
                    <span className="block text-xs text-cream">
                      {p.done} de {p.total} blocos{p.retries > 0 ? ` · ${p.retries} ${p.retries === 1 ? "nova tentativa" : "novas tentativas"}` : ""}
                    </span>
                    <span className="block h-1.5 overflow-hidden rounded-full bg-wine-soft" role="progressbar" aria-valuenow={p.done} aria-valuemin={0} aria-valuemax={p.total} aria-label="Blocos do texto traduzidos">
                      <span className="block h-full rounded-full bg-rose transition-[width]" style={{ width: `${(p.done / p.total) * 100}%` }} />
                    </span>
                  </span>
                );
              })()}
              {/* "0 de N" parado por minutos assusta: o limite de pedidos da Venice explica a pausa. */}
              {s.kind === "narration" && s.status === "running" && (
                <span className="mt-1 block max-w-md text-xs text-muted">
                  A Venice limita 60 pedidos por minuto; em histórias longas a narração pode pausar alguns instantes.
                </span>
              )}
              {(s.status === "done" || s.status === "skipped") && (() => {
                // Passo pulado (manualmente ou ao cancelar): o erro antigo não vale mais, só avisa que foi pulado.
                const note = stepNote(s.kind, s.result, settings.intensity) ?? (s.status === "skipped" ? "Etapa pulada." : null);
                return note ? <span className="block text-xs text-muted">{note}</span> : null;
              })()}
              {s.status === "done" && s.kind === "part_text" && (() => {
                const r = s.result as { replaced?: unknown; warnings?: unknown } | null;
                const w = Array.isArray(r?.warnings) ? r.warnings.filter((x): x is string => typeof x === "string") : [];
                if (r?.replaced !== true || w.length === 0) return null;
                return (
                  <span className="mt-1 block max-w-xl rounded-md border border-amber/40 bg-amber/10 px-2 py-1.5 text-xs text-amber">
                    <strong className="block">Texto substituído. Fica desatualizado:</strong>
                    <ul className="list-disc space-y-0.5 pl-4">
                      {w.map((x) => (
                        <li key={x}>{x}</li>
                      ))}
                    </ul>
                  </span>
                );
              })()}
              {s.status === "waiting" && <span className="ml-2 text-xs text-muted">na fila da Venice</span>}
              {s.error && s.status !== "skipped" && <span className="block text-xs text-amber">{s.error}</span>}
            </span>
            {s.status === "done" && s.kind === "part_text" && story && (
              <Link href={`/admin/historias/${story.id}/texto`} className="text-xs text-rose hover:underline">
                ver
              </Link>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
