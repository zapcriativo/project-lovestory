import Image from "next/image";
import { coverUrl } from "@/lib/data";
import { cx } from "@/components/ui";
import { getT } from "@/lib/i18n/server";

// Paletas para a capa provisória (enquanto não há ilustração), na direção de arte do app.
const gradients = [
  "from-[#5b1f3a] via-[#3a1630] to-[#1a0f16]",
  "from-[#8a3b4f] via-[#4a2539] to-[#1a0f16]",
  "from-[#4b2a5e] via-[#33192a] to-[#1a0f16]",
  "from-[#a2563f] via-[#5b1f3a] to-[#1a0f16]",
  "from-[#6b3c74] via-[#3a1630] to-[#140b11]",
];

function hash(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

export async function StoryCover({
  story,
  sizes = "(min-width: 768px) 220px, 45vw",
  priority,
  className,
  showTitle = true,
}: {
  story: { slug: string | null; title: string | null; cover_path: string | null; cover_alt: string | null };
  sizes?: string;
  priority?: boolean;
  className?: string;
  showTitle?: boolean;
}) {
  const t = await getT();
  const url = coverUrl(story.cover_path);
  const title = story.title ?? "";
  return (
    <div className={cx("relative aspect-[3/4] overflow-hidden rounded-xl bg-wine", className)}>
      {url ? (
        <Image src={url} alt={story.cover_alt ?? t("cover.alt", { title })} fill sizes={sizes} priority={priority} className="object-cover" />
      ) : (
        <div
          className={cx("absolute inset-0 bg-gradient-to-b", gradients[hash(story.slug ?? title) % gradients.length])}
          role="img"
          aria-label={t("cover.placeholderAlt", { title })}
        >
          <div className="absolute -right-8 -top-8 size-40 rounded-full bg-amber/20 blur-3xl" />
          <div className="absolute -bottom-10 -left-6 size-40 rounded-full bg-rose/25 blur-3xl" />
        </div>
      )}
      {showTitle && (
        <>
          <div className="absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/75 via-black/25 to-transparent" />
          <p className="absolute inset-x-3 bottom-3 font-serif text-[clamp(1.1rem,2.2vw,1.65rem)] italic leading-[1.05] text-cream drop-shadow-lg">
            {title}
          </p>
        </>
      )}
    </div>
  );
}
