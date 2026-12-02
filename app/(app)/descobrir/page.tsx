import type { Metadata } from "next";
import Link from "next/link";
import { coverUrl, getCatalog, getLibrary, getTags, requireViewer, accessContext } from "@/lib/data";
import { isLockedInLibrary } from "@/lib/access";
import { HeroCarousel, type HeroSlide } from "@/components/hero-carousel";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { Chip, Icon } from "@/components/ui";
import { ContinueReading } from "@/components/continue-reading";

export const metadata: Metadata = { title: "Descobrir" };

export default async function DiscoverPage({ searchParams }: PageProps<"/descobrir">) {
  const params = await searchParams;
  const tag = typeof params.tag === "string" ? params.tag : undefined;
  const status = params.status === "ongoing" || params.status === "complete" ? params.status : undefined;

  const viewer = await requireViewer();
  const [all, filtered, tags, library] = await Promise.all([
    getCatalog(),
    getCatalog({ tags: tag ? [tag] : undefined, status }),
    getTags(),
    getLibrary(viewer),
  ]);

  const progressBySlug = new Map(library.filter((i) => i.progress).map((i) => [i.story.slug, i]));
  const viaById = new Map(library.map((i) => [i.story.id, i.via]));
  const featured = all.filter((s) => s.featured).concat(all.filter((s) => !s.featured)).slice(0, 3);

  const slides: HeroSlide[] = featured.map((s) => {
    const prog = progressBySlug.get(s.slug)?.progress;
    const chapter = prog?.chapters?.number;
    return {
      slug: s.slug!,
      title: s.title!,
      tagline: s.tagline,
      coverUrl: coverUrl(s.cover_path),
      coverAlt: s.cover_alt,
      ctaHref: `/ler/${s.slug}/${chapter ?? 1}`,
      ctaLabel: chapter ? "Continuar lendo" : "Começar a ler",
    };
  });

  const free = filtered.filter((s) => s.tier === "free");
  const premium = filtered.filter((s) => s.tier === "premium");
  const representation = tags.filter((t) => t.kind === "representation" || t.slug === "leve");
  const hrefWith = (next: { tag?: string; status?: string }) => {
    const sp = new URLSearchParams();
    if (next.tag) sp.set("tag", next.tag);
    if (next.status) sp.set("status", next.status);
    const q = sp.toString();
    return q ? `/descobrir?${q}` : "/descobrir";
  };
  const locked = (s: (typeof filtered)[number]) =>
    isLockedInLibrary(accessContext(viewer, s, viaById.get(s.id) ?? null)) && s.tier === "premium";

  return (
    <div className="space-y-12 pt-4 md:pt-6">
      <HeroCarousel slides={slides} />

      <ContinueReading items={library.filter((i) => i.progress).slice(0, 4)} viewer={viewer} />

      <section className="space-y-6">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-serif text-3xl text-cream">Descobrir histórias</h2>
          <Link href="/buscar" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-rose hover:underline">
            Ver todas <Icon name="arrow-right" className="size-4" />
          </Link>
        </div>

        <div className="no-scrollbar -mx-4 flex gap-2.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
          <Chip href="/descobrir" active={!tag && !status}>
            Todas
          </Chip>
          {representation.map((t) => (
            <Chip key={t.slug} href={hrefWith({ tag: tag === t.slug ? undefined : t.slug, status })} active={tag === t.slug}>
              {t.name}
            </Chip>
          ))}
          <Chip href={hrefWith({ tag, status: status === "ongoing" ? undefined : "ongoing" })} active={status === "ongoing"}>
            Em andamento
          </Chip>
          <Chip href={hrefWith({ tag, status: status === "complete" ? undefined : "complete" })} active={status === "complete"}>
            Completas
          </Chip>
        </div>

        {filtered.length === 0 && (
          <p className="rounded-xl border border-line/60 bg-plum px-5 py-8 text-center text-muted">
            Nenhuma novelinha com esse filtro ainda.
          </p>
        )}

        {free.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-serif text-2xl text-cream">Grátis</h3>
              {!viewer.hasPremium && (
                <p className="text-sm text-muted">
                  Você acompanha <strong className="text-cream">{viewer.freeSlotsUsed} de 2</strong> novelinhas grátis em publicação.
                </p>
              )}
            </div>
            <StoryGrid>
              {free.map((s) => (
                <StoryCard key={s.id} story={s} />
              ))}
            </StoryGrid>
          </div>
        )}

        {premium.length > 0 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-serif text-2xl text-cream">Premium</h3>
              {!viewer.hasPremium && (
                <Link href="/assinatura" className="text-sm text-amber hover:underline">
                  Assine para ler todas
                </Link>
              )}
            </div>
            <StoryGrid>
              {premium.map((s) => (
                <StoryCard key={s.id} story={s} locked={locked(s)} />
              ))}
            </StoryGrid>
          </div>
        )}
      </section>
    </div>
  );
}
