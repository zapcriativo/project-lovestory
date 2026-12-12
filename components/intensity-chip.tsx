import Link from "next/link";
import type { ReactNode } from "react";
import { cx, Icon } from "@/components/ui";
import { intensityOf } from "@/components/story-meta";

/**
 * Chip de filtro de intensidade: nome + os mesmos corações em chamas do selo dos cards
 * (Leve = 1, Média = 2, Intensa = 3). Os ícones são decorativos; o nome é o texto do link.
 */
export function IntensityChip({ tag, href, active }: { tag: { slug: string; name: string; kind: string }; href: string; active?: boolean }): ReactNode {
  const intensity = intensityOf([tag]);
  if (!intensity) return null;
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className={cx(
        "inline-flex shrink-0 items-center gap-2 rounded-full border px-4 py-1.5 text-sm transition",
        active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70",
      )}
    >
      {tag.name}
      <span className="inline-flex items-center" aria-hidden>
        {Array.from({ length: intensity.level }, (_, i) => (
          <Icon key={i} name="heart-flame" className={cx("size-3.5", active ? "text-night" : "text-rose")} />
        ))}
      </span>
    </Link>
  );
}
