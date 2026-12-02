import Link from "next/link";
import type { LibraryItem, Viewer } from "@/lib/data";
import { accessContext } from "@/lib/data";
import { isLockedInLibrary } from "@/lib/access";
import { StoryCover } from "@/components/story-cover";
import { Icon } from "@/components/ui";

export function ContinueReading({ items, viewer, title = "Continuar lendo" }: { items: LibraryItem[]; viewer: Viewer; title?: string }) {
  if (!items.length) return null;
  return (
    <section className="space-y-4">
      <h2 className="font-serif text-2xl text-cream">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        {items.map(({ story, progress, via }) => {
          const locked = isLockedInLibrary(accessContext(viewer, story, via)) && (progress?.chapters?.number ?? 1) > 1;
          const chapter = progress?.chapters;
          const pct = Math.round(Number(progress?.position ?? 0) * 100);
          return (
            <Link
              key={story.id}
              href={locked ? `/historia/${story.slug}` : `/ler/${story.slug}/${chapter?.number ?? 1}`}
              className="flex items-center gap-4 rounded-xl border border-line/60 bg-plum p-3 transition hover:border-rose/50"
            >
              <StoryCover story={story} className="w-16 shrink-0 rounded-lg" showTitle={false} sizes="64px" />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="truncate font-serif text-lg text-cream">{story.title}</p>
                <p className="truncate text-sm text-muted">
                  {chapter ? `Cap. ${chapter.number} · ${chapter.title}` : "Ainda não começou"}
                </p>
                <div className="h-1 overflow-hidden rounded-full bg-wine-soft">
                  <div className="h-full rounded-full bg-rose" style={{ width: `${pct}%` }} />
                </div>
              </div>
              {locked ? (
                <Icon name="lock" className="size-5 shrink-0 text-muted" />
              ) : (
                <Icon name="arrow-right" className="size-5 shrink-0 text-rose" />
              )}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
