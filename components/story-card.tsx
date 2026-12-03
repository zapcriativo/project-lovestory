import Link from "next/link";
import type { StoryRow } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { DurationPill } from "@/components/story-meta";
import { Badge, Icon } from "@/components/ui";

export type StoryCardStory = Pick<
  StoryRow,
  "slug" | "title" | "cover_path" | "cover_alt" | "is_free_now" | "narration_seconds" | "target_minutes" | "word_count" | "has_narration"
>;

/**
 * Cartão do catálogo. `locked` = a pessoa só tem a amostra grátis (cadeado no canto).
 * Abaixo da capa: duração (fone quando há narração) e, opcionalmente, um rodapé (progresso, motivo).
 */
export function StoryCard({ story, locked, footer }: { story: StoryCardStory; locked?: boolean; footer?: React.ReactNode }) {
  const free = Boolean(story.is_free_now);
  return (
    <Link
      href={`/historia/${story.slug}`}
      className="group block space-y-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rose"
    >
      <div className="relative transition duration-300 group-hover:-translate-y-1">
        <StoryCover story={story} className={free ? "ring-2 ring-amber/70" : "ring-1 ring-line/60 group-hover:ring-rose/60"} />
        {free && (
          <span className="absolute left-2 top-2">
            <Badge tone="amber">
              <Icon name="gift" className="size-3.5" /> Grátis do mês
            </Badge>
          </span>
        )}
        {locked && !free && (
          <span className="absolute right-2 top-2 rounded-full bg-night/85 p-1.5 text-cream" title="Só a amostra grátis">
            <Icon name="lock" className="size-4" />
            <span className="sr-only">Só a amostra grátis</span>
          </span>
        )}
      </div>
      <div className="flex min-h-5 flex-wrap items-center justify-between gap-x-2 gap-y-1 px-0.5">
        <DurationPill story={story} narrated={story.has_narration} />
        {locked && !free && <span className="text-[11px] text-muted">Amostra</span>}
      </div>
      {footer && <div className="flex">{footer}</div>}
    </Link>
  );
}

export function StoryGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}
