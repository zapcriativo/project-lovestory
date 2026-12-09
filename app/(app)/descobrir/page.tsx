import type { Metadata } from "next";
import Link from "next/link";
import { coverUrl, getCatalog, getCategories, getCharacters, getCurrentFreeStory, getFollowedCharactersNews, getLibrary, getOrigins, requireViewer } from "@/lib/data";
import { HeroCarousel, type HeroSlide } from "@/components/hero-carousel";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { CollectionCard, storiesCountLabel } from "@/components/collection-card";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { AllCircle, CharacterCircle } from "@/components/character-avatar";
import { countryFlag, countryLabel, isCountryCode } from "@/lib/format";
import { durationLabel } from "@/components/story-meta";
import { ContinueReading } from "@/components/continue-reading";
import { FreeMonthFeature } from "@/components/free-month-feature";
import { fullPositionToSample } from "@/lib/access";

export const metadata: Metadata = { title: "Descobrir" };

export default async function DiscoverPage({ searchParams }: PageProps<"/descobrir">) {
  const params = await searchParams;
  const personagem = typeof params.personagem === "string" && /^[a-z0-9-]{1,80}$/.test(params.personagem) ? params.personagem : undefined;
  const origem = typeof params.origem === "string" && isCountryCode(params.origem.toUpperCase()) ? params.origem.toUpperCase() : undefined;

  const viewer = await requireViewer();
  const [all, filtered, characters, origins, news, library, freeStory, categories] = await Promise.all([
    getCatalog(),
    getCatalog({ character: personagem, origin: origem }),
    getCharacters({ origin: origem, protagonistsOnly: true }),
    getOrigins({ protagonistsOnly: true }),
    getFollowedCharactersNews(),
    getLibrary(viewer),
    getCurrentFreeStory(),
    getCategories(),
  ]);

  const progressBySlug = new Map(library.filter((i) => i.progress).map((i) => [i.story.slug, i]));
  // O destaque do topo não repete a grátis do mês, que tem seção própria logo abaixo.
  const heroPool = all.filter((s) => s.id !== freeStory?.id);
  const featured = heroPool.filter((s) => s.featured).concat(heroPool.filter((s) => !s.featured)).slice(0, 3);

  const slides: HeroSlide[] = featured.map((s) => {
    const item = progressBySlug.get(s.slug);
    const prog = item?.progress;
    // Na amostra, "lida" é relativo à amostra (igual à página da história e a "Continuar lendo").
    const sampleDone =
      s.access.level === "sample" && prog && item?.sampleRatio ? fullPositionToSample(prog.position ?? 0, item.sampleRatio) >= 0.99 : false;
    return {
      slug: s.slug!,
      title: s.title!,
      tagline: s.tagline,
      coverUrl: coverUrl(s.cover_path),
      coverAlt: s.cover_alt,
      ctaHref: sampleDone ? "/assinatura" : `/ler/${s.slug}`,
      ctaLabel: sampleDone
        ? "Amostra lida · Assinar para continuar"
        : prog
          ? "Continuar lendo"
          : s.access.level === "sample"
            ? "Ler amostra grátis"
            : s.access.reason === "always_free"
              ? "Ler grátis"
              : "Começar a ler",
      meta: [durationLabel(s), s.has_narration ? "narrada" : null].filter(Boolean).join(" · "),
      locked: s.access.level !== "full",
      alwaysFree: Boolean(s.always_free),
      tags: s.tags,
    };
  });

  const hrefWith = (next: { personagem?: string; origem?: string }) => {
    const sp = new URLSearchParams();
    if (next.personagem) sp.set("personagem", next.personagem);
    if (next.origem) sp.set("origem", next.origem);
    const q = sp.toString();
    return q ? `/descobrir?${q}` : "/descobrir";
  };
  const selectedCharacter = characters.find((c) => c.slug === personagem);
  const hasFilter = Boolean(personagem || origem);
  const locked = (s: (typeof filtered)[number]) => s.access.level !== "full";
  const hasAlwaysFree = all.some((s) => s.always_free);

  return (
    <div className="space-y-12 pt-4 md:pt-6">
      <HeroCarousel slides={slides} />

      {freeStory && (
        <FreeMonthFeature story={freeStory} hasPremium={viewer.hasPremium} progress={progressBySlug.get(freeStory.slug)?.progress?.position} />
      )}

      <ContinueReading items={library.filter((i) => i.progress && (i.progress.position ?? 0) < 0.99).slice(0, 4)} />

      {news.length > 0 && (
        <section className="space-y-4" aria-labelledby="news-title">
          <h2 id="news-title" className="font-serif text-3xl text-cream">
            Novidades de quem você segue
          </h2>
          <StoryGrid>
            {news.slice(0, 4).map(({ story, because }) => (
              <StoryCard
                key={story.id}
                story={story}
                locked={locked(story)}
                footer={<Badge tone="rose">{because.map((c) => c.name).join(" · ")}</Badge>}
              />
            ))}
          </StoryGrid>
        </section>
      )}

      {categories.length > 0 && (
        <section className="space-y-4" aria-labelledby="themes-title">
          <h2 id="themes-title" className="font-serif text-3xl text-cream">
            Explorar por tema
          </h2>
          <ul className="no-scrollbar -mx-4 flex snap-x gap-4 overflow-x-auto px-4 pb-1 pt-1 md:mx-0 md:grid md:grid-cols-4 md:gap-x-4 md:gap-y-6 md:overflow-visible md:px-0">
            {categories.map((c) => (
              <li key={c.id} className="w-36 shrink-0 snap-start md:w-auto">
                <CollectionCard
                  href={`/categoria/${c.slug}`}
                  slug={c.slug}
                  title={c.name}
                  coverPath={c.cover_path}
                  coverAlt={c.cover_alt}
                  caption={storiesCountLabel(c.published_stories)}
                />
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-6">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-serif text-3xl text-cream">Descobrir histórias</h2>
          {all.length > 0 && (
            <Link href="/buscar" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-rose hover:underline">
              Ver todas <Icon name="arrow-right" className="size-4" />
            </Link>
          )}
        </div>

        {origins.length > 1 && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label="Filtrar por origem">
            {origins.map((o) => (
              <Link
                key={o.code}
                href={hrefWith({
                  // Ao trocar a origem, mantém a personagem só se ela existir nessa origem.
                  personagem: origem === o.code ? personagem : undefined,
                  origem: origem === o.code ? undefined : o.code,
                })}
                scroll={false}
                aria-current={origem === o.code ? "true" : undefined}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose ${
                  origem === o.code ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70"
                }`}
              >
                <span aria-hidden>{countryFlag(o.code)}</span>
                {countryLabel(o.code)}
              </Link>
            ))}
          </div>
        )}

        {characters.length > 0 && (
          <nav aria-label="Filtrar por personagem">
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 pt-1 md:mx-0 md:px-0">
              <AllCircle href={hrefWith({ origem })} active={!personagem} />
              {characters.map((c) => (
                <CharacterCircle
                  key={c.id}
                  character={c}
                  href={hrefWith({ personagem: personagem === c.slug ? undefined : c.slug, origem })}
                  active={personagem === c.slug}
                />
              ))}
            </div>
          </nav>
        )}

        {all.length > 0 && (
          <div className="no-scrollbar -mx-4 flex items-center gap-2.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            {hasAlwaysFree ? (
              <Link
                href="/buscar?gratis=1"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-lilac/60 px-3 py-1 text-xs text-lilac transition hover:bg-lilac/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lilac"
              >
                <Icon name="unlock" className="size-4" /> Grátis
              </Link>
            ) : freeStory && (
              <Link
                href="/buscar?gratis=1"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-amber/60 px-3 py-1 text-xs text-amber transition hover:bg-amber/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                <Icon name="gift" className="size-4" /> Grátis do mês
              </Link>
            )}
            <Link href="/buscar" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1.5 text-sm text-rose hover:underline">
              Mais filtros (tags) <Icon name="arrow-right" className="size-4" />
            </Link>
          </div>
        )}

        {selectedCharacter && (
          <p className="text-sm text-muted">
            Histórias de <strong className="text-cream">{selectedCharacter.name}</strong> ·{" "}
            <Link href={`/personagem/${selectedCharacter.slug}`} className="text-rose hover:underline">
              Ver perfil
            </Link>
          </p>
        )}

        {filtered.length === 0 && (
          <div className="space-y-4 rounded-xl border border-line/60 bg-plum px-5 py-8 text-center">
            <p className="text-muted">
              {hasFilter
                ? "Nenhuma história com esses filtros ainda. Que tal outra combinação?"
                : "As primeiras histórias estão quase prontas. Volte em breve para começar a ler."}
            </p>
            {hasFilter && (
              <Link href="/descobrir" className={buttonStyles.outline}>
                Limpar filtros
              </Link>
            )}
          </div>
        )}

        {filtered.length > 0 && (
          <div className="space-y-4">
            {!viewer.hasPremium && (
              <p className="text-sm leading-relaxed text-muted">
                <span className="mr-1.5 inline-block align-[-3px]">
                  <Icon name="lock" className="size-4" />
                </span>
                No plano grátis você lê o começo de cada história
                {hasAlwaysFree ? " — e as marcadas como Grátis, inteiras e com narração." : "."}{" "}
                <Link href="/assinatura" className="whitespace-nowrap font-semibold text-amber hover:underline">
                  Premium: todas inteiras, com narração
                </Link>
              </p>
            )}
            <StoryGrid>
              {filtered.map((s) => (
                <StoryCard key={s.id} story={s} locked={locked(s)} />
              ))}
            </StoryGrid>
          </div>
        )}
      </section>
    </div>
  );
}
