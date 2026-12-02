import Link from "next/link";
import type { StoryRow } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { Badge, Icon } from "@/components/ui";

export function StoryCard({
  story,
  locked,
  footer,
}: {
  story: Pick<StoryRow, "slug" | "title" | "cover_path" | "cover_alt" | "tier" | "is_complete">;
  locked?: boolean;
  footer?: React.ReactNode;
}) {
  return (
    <Link href={`/historia/${story.slug}`} className="group block space-y-2.5">
      <div className="relative transition duration-300 group-hover:-translate-y-1">
        <StoryCover story={story} className="ring-1 ring-line/60 group-hover:ring-rose/60" />
        {story.tier === "premium" && (
          <span className="absolute left-2 top-2">
            <Badge tone="amber">Premium</Badge>
          </span>
        )}
        {locked && (
          <span className="absolute right-2 top-2 rounded-full bg-night/80 p-1.5 text-cream" aria-label="Bloqueada">
            <Icon name="lock" className="size-4" />
          </span>
        )}
      </div>
      <div className="flex justify-center">
        {footer ?? <Badge>{story.is_complete ? "Completa" : "Em andamento"}</Badge>}
      </div>
    </Link>
  );
}

export function StoryGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">{children}</div>;
}
