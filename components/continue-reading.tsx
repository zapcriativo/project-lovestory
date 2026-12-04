import Link from "next/link";
import type { LibraryItem } from "@/lib/data";
import { fullPositionToSample } from "@/lib/access";
import { formatDuration } from "@/lib/format";
import { StoryCover } from "@/components/story-cover";
import { Icon } from "@/components/ui";

/**
 * Lista "continuar": um cartão por história com o quanto já foi lido e, se houver, onde parou na narração.
 * Quem só tem a amostra continua na amostra (cadeado) e vê o progresso RELATIVO À AMOSTRA, igual à página
 * da história ("50% da amostra"). Isso depende de `sampleRatio` no item; sem ele, mostra só "Amostra grátis"
 * (sem percentual nem barra), para não exibir um número que não bate com o resto do app.
 */
export function ContinueReading({ items, title = "Continuar lendo" }: { items: LibraryItem[]; title?: string }) {
  if (!items.length) return null;
  const headingId = `continue-${title.toLowerCase().replace(/[^a-z]+/g, "-")}`;
  return (
    <section className="space-y-4" aria-labelledby={headingId}>
      <h2 id={headingId} className="font-serif text-2xl text-cream">
        {title}
      </h2>
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3 sm:grid-cols-2">
        {items.map((item) => {
          const { story, progress, access } = item;
          const locked = access.level !== "full";
          const isSample = access.level === "sample";
          const position = Number(progress?.position ?? 0);
          // Na amostra, o percentual é sobre a amostra (fullPositionToSample); sem a proporção, não há percentual.
          const ratio = isSample ? sampleRatioOf(item) : null;
          const pct = isSample
            ? ratio
              ? Math.round(fullPositionToSample(position, ratio) * 100)
              : null
            : Math.round(position * 100);
          const audio = !locked && story.has_narration && (progress?.audioSeconds ?? 0) > 3 ? progress!.audioSeconds : 0;
          const readLabel = isSample
            ? pct === null
              ? "Amostra grátis"
              : pct >= 99
                ? "Amostra lida"
                : `${pct}% da amostra`
            : progress
              ? pct! >= 99
                ? "Lida até o fim"
                : `${pct}% lido`
              : "Ainda não começou";
          const parts = [
            readLabel,
            audio ? `ouviu ${formatDuration(audio)}${story.narration_seconds ? ` de ${formatDuration(story.narration_seconds)}` : ""}` : null,
          ].filter(Boolean);
          return (
            <li key={story.id} className="min-w-0">
              <Link
                href={`/ler/${story.slug}`}
                className="flex items-center gap-4 rounded-xl border border-line/60 bg-plum p-3 transition hover:border-rose/50 focus-visible:outline-2 focus-visible:outline-rose"
              >
                <StoryCover story={story} className="w-16 shrink-0 rounded-lg" showTitle={false} sizes="64px" />
                <div className="min-w-0 flex-1 space-y-1.5">
                  <p className="truncate font-serif text-lg text-cream">{story.title}</p>
                  <p className="truncate text-sm text-muted">{parts.join(" · ")}</p>
                  {pct !== null && (
                    <div
                      className="h-1 overflow-hidden rounded-full bg-wine-soft"
                      role="progressbar"
                      aria-valuenow={pct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={isSample ? `Progresso na amostra de ${story.title}` : `Progresso em ${story.title}`}
                    >
                      <div className="h-full rounded-full bg-rose" style={{ width: `${pct}%` }} />
                    </div>
                  )}
                </div>
                {locked ? (
                  <Icon name="lock" className="size-5 shrink-0 text-muted" />
                ) : (
                  <Icon name={audio ? "headphones" : "arrow-right"} className="size-5 shrink-0 text-rose" />
                )}
                {locked && <span className="sr-only">Só a amostra grátis</span>}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Proporção da amostra (0–1 do texto completo), quando a consulta a fornece; senão null. */
function sampleRatioOf(item: LibraryItem): number | null {
  const ratio = Number((item as LibraryItem & { sampleRatio?: number | null }).sampleRatio ?? 0);
  return ratio > 0 ? ratio : null;
}
