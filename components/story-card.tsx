import Link from "next/link";
import type { StoryRow } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { freeKind, freeRing } from "@/components/story-meta";
import { DurationPill, FreeBadge, IntensityFlames } from "@/components/story-badges";
import { getT } from "@/lib/i18n/server";
import { Icon } from "@/components/ui";

export type StoryCardStory = Pick<
  StoryRow,
  "slug" | "title" | "cover_path" | "cover_alt" | "is_free_now" | "always_free" | "narration_seconds" | "target_minutes" | "word_count" | "has_narration"
> & {
  /** Tags da história; só a de intensidade é usada aqui (corações em chamas). Sem tags, eles não aparecem. */
  tags?: { slug: string; name: string; kind: string }[];
};

/**
 * Cartão do catálogo. `locked` = a pessoa só tem a amostra grátis (cadeado no canto).
 * Selo no canto: "Grátis" (sempre grátis, lilás) ou "Grátis do mês" (âmbar); com selo, sem cadeado.
 * Abaixo da capa: duração (fone quando há narração), intensidade em corações em chamas e, opcionalmente, um rodapé (progresso, motivo).
 */
export async function StoryCard({ story, locked, footer }: { story: StoryCardStory; locked?: boolean; footer?: React.ReactNode }) {
  const t = await getT();
  const free = freeKind(story) !== null;
  return (
    <Link
      href={`/historia/${story.slug}`}
      className="group block space-y-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rose"
    >
      <div className="relative transition duration-300 group-hover:-translate-y-1">
        <StoryCover story={story} className={freeRing(story) ?? "ring-1 ring-line/60 group-hover:ring-rose/60"} />
        {free && (
          <span className="absolute left-2 top-2">
            <FreeBadge story={story} />
          </span>
        )}
        {locked && !free && (
          <span className="absolute right-2 top-2 rounded-full bg-night/85 p-1.5 text-cream" title={t("common.sampleOnly")}>
            <Icon name="lock" className="size-4" />
            <span className="sr-only">{t("common.sampleOnly")}</span>
          </span>
        )}
      </div>
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-0.5">
        <span className="inline-flex items-center gap-2">
          <DurationPill story={story} narrated={story.has_narration} />
          <IntensityFlames tags={story.tags} size="xs" />
        </span>
        {locked && !free && <span className="text-[11px] text-muted">{t("common.sample")}</span>}
      </div>
      {footer && <div className="flex">{footer}</div>}
    </Link>
  );
}

export function StoryGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}
