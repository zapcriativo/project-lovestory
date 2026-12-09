import Link from "next/link";
import { StoryCover } from "@/components/story-cover";

/**
 * Cartão de coleção (categoria/tema ou série): capa 3:4 com o título por cima (ou capa provisória em gradiente) e uma
 * linha de apoio embaixo ("12 histórias"). Mesmo visual dos cartões de história, para a grade ficar uniforme.
 */
export function CollectionCard({
  href,
  slug,
  title,
  coverPath,
  coverAlt,
  caption,
  className,
}: {
  href: string;
  slug: string;
  title: string;
  coverPath: string | null;
  coverAlt: string | null;
  caption: string;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={`group block space-y-2 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-rose ${className ?? ""}`}
    >
      <div className="transition duration-300 group-hover:-translate-y-1">
        <StoryCover
          story={{ slug, title, cover_path: coverPath, cover_alt: coverAlt }}
          sizes="(min-width: 1024px) 220px, (min-width: 640px) 30vw, 45vw"
          className="ring-1 ring-line/60 group-hover:ring-rose/60"
        />
      </div>
      <p className="px-0.5 text-xs text-muted">{caption}</p>
    </Link>
  );
}

export function storiesCountLabel(n: number) {
  return `${n} ${n === 1 ? "história" : "histórias"}`;
}
