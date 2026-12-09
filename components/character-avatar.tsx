import Image from "next/image";
import Link from "next/link";
import { characterAvatarUrl, type CharacterSummary } from "@/lib/data";
import { cx } from "@/components/ui";
import { getT } from "@/lib/i18n/server";

// Paletas do avatar provisório (sem foto), na mesma direção de arte das capas.
const gradients = [
  "from-[#8a3b4f] to-[#33192a]",
  "from-[#5b1f3a] to-[#24141e]",
  "from-[#6b3c74] to-[#33192a]",
  "from-[#a2563f] to-[#5b1f3a]",
  "from-[#4b2a5e] to-[#24141e]",
];

function hash(text: string) {
  let h = 0;
  for (const ch of text) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(h);
}

function initials(name: string) {
  const words = name.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words;
  return letters.map((w) => [...w][0]?.toUpperCase() ?? "").join("");
}

const sizeClass = { sm: "size-10 text-xs", md: "size-16 text-lg", lg: "size-32 text-4xl md:size-40" } as const;
const sizesAttr = { sm: "40px", md: "64px", lg: "(min-width: 768px) 160px, 128px" } as const;
export type AvatarSize = keyof typeof sizeClass;

type AvatarCharacter = Pick<CharacterSummary, "slug" | "name" | "kind" | "avatar_path" | "avatar_alt">;

/** Círculo com a foto de perfil; sem foto, iniciais sobre gradiente. Casal sem foto = dois círculos sobrepostos. */
export async function CharacterAvatar({
  character,
  size = "md",
  className,
  priority,
}: {
  character: AvatarCharacter;
  size?: AvatarSize;
  className?: string;
  priority?: boolean;
}) {
  const t = await getT();
  const url = characterAvatarUrl(character.avatar_path);
  const base = cx("relative inline-block shrink-0 overflow-hidden rounded-full bg-wine ring-1 ring-line/60", sizeClass[size]);

  if (url) {
    return (
      <span className={cx(base, className)}>
        <Image src={url} alt={character.avatar_alt || character.name} fill sizes={sizesAttr[size]} priority={priority} className="object-cover" />
      </span>
    );
  }

  if (character.kind === "couple") {
    const parts = character.name.split(/\s*(?:&|\be\b|\+)\s*/i).filter(Boolean);
    const [a, b] = [parts[0] ?? character.name, parts[1] ?? parts[0] ?? character.name];
    // Cada metade ocupa ~62% do espaço e elas se sobrepõem no meio.
    const half = "absolute top-0 flex size-[62%] items-center justify-center rounded-full bg-gradient-to-br font-serif text-cream ring-2 ring-night";
    return (
      <span
        role="img"
        aria-label={t("characterAvatar.couple", { name: character.name })}
        className={cx("relative inline-block shrink-0", sizeClass[size].replace(/text-\S+/, ""), className)}
      >
        <span className={cx(half, "left-0 top-[19%]", gradients[hash(a) % gradients.length])}>
          <span className={size === "sm" ? "text-[10px]" : size === "md" ? "text-sm" : "text-2xl"}>{initials(a)}</span>
        </span>
        <span className={cx(half, "right-0 top-[19%]", gradients[hash(b + "x") % gradients.length])}>
          <span className={size === "sm" ? "text-[10px]" : size === "md" ? "text-sm" : "text-2xl"}>{initials(b)}</span>
        </span>
      </span>
    );
  }

  return (
    <span
      role="img"
      aria-label={character.avatar_alt || character.name}
      className={cx(base, "flex items-center justify-center bg-gradient-to-br font-serif text-cream", gradients[hash(character.slug) % gradients.length], className)}
    >
      {initials(character.name)}
    </span>
  );
}

/** Item da fileira de filtros: círculo com o nome embaixo. Alvo de toque ≥ 44px, foco visível. */
export function CharacterCircle({
  character,
  href,
  active,
  label,
}: {
  character: AvatarCharacter;
  href: string;
  active?: boolean;
  label?: string;
}) {
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className="group flex w-[4.75rem] shrink-0 flex-col items-center gap-1.5 rounded-xl p-1 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
    >
      <CharacterAvatar
        character={character}
        className={cx("transition", active ? "ring-2 ring-rose ring-offset-2 ring-offset-night" : "group-hover:ring-rose/70")}
      />
      <span className={cx("line-clamp-2 text-xs leading-tight", active ? "font-semibold text-rose" : "text-cream/90")}>{label ?? character.name}</span>
    </Link>
  );
}

/** Círculo "Todas" (primeiro item da fileira). */
export async function AllCircle({ href, active }: { href: string; active?: boolean }) {
  const t = await getT();
  return (
    <Link
      href={href}
      scroll={false}
      aria-current={active ? "true" : undefined}
      className="group flex w-[4.75rem] shrink-0 flex-col items-center gap-1.5 rounded-xl p-1 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
    >
      <span
        className={cx(
          "flex size-16 items-center justify-center rounded-full bg-wine text-cream ring-1 ring-line/60 transition",
          active ? "ring-2 ring-rose ring-offset-2 ring-offset-night" : "group-hover:ring-rose/70",
        )}
      >
        <svg viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" aria-hidden>
          <path d="M5 5h5v5H5zM14 5h5v5h-5zM5 14h5v5H5zM14 14h5v5h-5z" />
        </svg>
      </span>
      <span className={cx("text-xs leading-tight", active ? "font-semibold text-rose" : "text-cream/90")}>{t("discover.all")}</span>
    </Link>
  );
}
