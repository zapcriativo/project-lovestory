import type { Metadata } from "next";
import Link from "next/link";
import { coverUrl, getCatalog, getCategories, getCurrentFreeStory, getFollowedCharactersNews, getLibrary, getOrigins, getSeriesShelf, getTags, getViewer } from "@/lib/data";
import { HeroCarousel, type HeroSlide } from "@/components/hero-carousel";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { Carousel } from "@/components/carousel";
import { CollectionCard } from "@/components/collection-card";
import { Badge, buttonStyles, Chip, Icon } from "@/components/ui";
import { IntensityChip } from "@/components/intensity-chip";
import { countryFlag, isCountryCode } from "@/lib/format";
import { formatCountry, formatLanguageName } from "@/lib/i18n/format";
import { DEFAULT_LANGUAGE } from "@/lib/constants";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { getT } from "@/lib/i18n/server";
import { durationLabel } from "@/components/story-meta";
import { ContinueReading } from "@/components/continue-reading";
import { FreeMonthFeature } from "@/components/free-month-feature";
import { fullPositionToSample } from "@/lib/access";
import { sampleRecent, shuffleRecent } from "@/lib/shuffle";

// Janela das mais recentes que o Descobrir embaralha a cada visita (a página é dinâmica: lê cookies e searchParams).
const RECENT_WINDOW = 30;
const eraOf = (s: { era?: string | null }) => s.era ?? "contemporary";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getT();
  return {
    title: { absolute: t("home.metaTitle") },
    description: t("home.metaDescription"),
    alternates: { canonical: "/" },
    openGraph: { title: t("home.metaTitle"), description: t("home.metaDescription"), type: "website", siteName: "Entrelinhas", locale: t.locale },
    robots: { index: true, follow: true },
  };
}

export default async function DiscoverPage({ searchParams }: PageProps<"/">) {
  const params = await searchParams;
  const origem = typeof params.origem === "string" && isCountryCode(params.origem.toUpperCase()) ? params.origem.toUpperCase() : undefined;

  const slugParam = (v: string | string[] | undefined) => (typeof v === "string" && /^[a-z0-9-]{1,80}$/.test(v) ? v : undefined);
  const representacao = slugParam(params.representacao);
  const intensidade = slugParam(params.intensidade);
  const estilo = slugParam(params.estilo);

  const t = await getT();
  // Idioma do site: só entra o que tem texto nele (o banco filtra; ver `lang` em lib/data.ts).
  const lang = t.locale;
  const viewer = await getViewer();
  const [all, filtered, origins, news, library, freeStory, categories, allTags, seriesShelf] = await Promise.all([
    getCatalog({ lang }),
    // Tags de grupos diferentes são E entre si (loadCatalog agrupa por tipo); no mesmo grupo seria OU.
    getCatalog({ origin: origem, tags: [representacao, intensidade, estilo].filter((x): x is string => Boolean(x)), lang }),
    getOrigins({ protagonistsOnly: true, lang }),
    getFollowedCharactersNews(new Date(), lang),
    viewer ? getLibrary(viewer, lang) : Promise.resolve([]),
    getCurrentFreeStory(lang),
    getCategories(lang),
    getTags(lang),
    getSeriesShelf(lang, 20),
  ]);
  const languageName = formatLanguageName(lang, lang);
  const showLanguageNotes = lang !== DEFAULT_LANGUAGE && !origem && !representacao && !intensidade && !estilo;

  const progressBySlug = new Map(library.filter((i) => i.progress).map((i) => [i.story.slug, i]));
  // O destaque do topo não repete a grátis do mês, que tem seção própria logo abaixo.
  const heroPool = all.filter((s) => s.id !== freeStory?.id);
  // Destaque: 3 da janela das mais recentes (destacadas primeiro na ordem do catálogo), sorteadas a cada visita.
  const featured = sampleRecent(heroPool, RECENT_WINDOW, 3, Math.random, eraOf);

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
        ? t("cta.sampleDone")
        : prog
          ? t("cta.continueReading")
          : s.access.level === "sample"
            ? t("cta.readSample")
            : s.access.reason === "always_free"
              ? t("cta.readFree")
              : t("cta.startReading"),
      meta: [durationLabel(s), s.has_narration ? t("discover.metaNarrated") : null].filter(Boolean).join(" · "),
      locked: s.access.level !== "full",
      alwaysFree: Boolean(s.always_free),
      tags: s.tags,
    };
  });

  // Só representações com ao menos uma história lançada neste idioma (`all` já vem filtrado por idioma), na ordem das tags.
  const inCatalog = new Set(all.flatMap((s) => s.tags.map((tg) => tg.slug)));
  const representations = allTags.filter((tg) => tg.kind === "representation" && inCatalog.has(tg.slug));
  const showRepresentations = representations.length > 1 || (representations.length > 0 && Boolean(representacao));

  const intensities = allTags.filter((tg) => tg.kind === "intensity" && inCatalog.has(tg.slug));
  const styles = allTags.filter((tg) => tg.kind === "style" && inCatalog.has(tg.slug));

  const hrefWith = (next: { origem?: string; representacao?: string; intensidade?: string; estilo?: string }) => {
    const sp = new URLSearchParams();
    if (next.origem) sp.set("origem", next.origem);
    if (next.representacao) sp.set("representacao", next.representacao);
    if (next.intensidade) sp.set("intensidade", next.intensidade);
    if (next.estilo) sp.set("estilo", next.estilo);
    const q = sp.toString();
    return q ? `/?${q}` : "/";
  };
  const hasFilter = Boolean(origem || representacao || intensidade || estilo);
  const locked = (s: (typeof filtered)[number]) => s.access.level !== "full";
  const hasAlwaysFree = all.some((s) => s.always_free);
  // Listagem: sem filtro, a janela das mais recentes é embaralhada (no servidor, uma vez por requisição); com filtro mantém a ordem.
  const listed = hasFilter ? filtered : shuffleRecent(filtered, RECENT_WINDOW, Math.random, eraOf);

  return (
    <div className="space-y-12 pt-4 md:pt-6">
      {/* h1 único da home. Para o visitante é a apresentação do site; para quem já entrou fica só para leitores de tela e buscadores. */}
      {viewer ? (
        <h1 className="sr-only">{t("home.title")}</h1>
      ) : (
        <header className="space-y-2">
          <h1 className="font-serif text-3xl leading-tight text-cream md:text-4xl">{t("home.title")}</h1>
          <p className="max-w-2xl text-muted">{t("home.subtitle")}</p>
        </header>
      )}

      <HeroCarousel slides={slides} />

      {freeStory && (
        <FreeMonthFeature story={freeStory} hasPremium={Boolean(viewer?.hasPremium)} progress={progressBySlug.get(freeStory.slug)?.progress?.position} />
      )}

      {/* Aqui só o que existe no idioma do site; a biblioteca e "Minhas leituras" mostram tudo (no original, se for o caso). */}
      <ContinueReading items={library.filter((i) => i.progress && (i.progress.position ?? 0) < 0.99 && i.story.language === lang).slice(0, 4)} />

      {news.length > 0 && (
        <section className="space-y-4" aria-labelledby="news-title">
          <h2 id="news-title" className="font-serif text-3xl text-cream">
            {t("discover.news")}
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
            {t("discover.themes")}
          </h2>
          <Carousel as="ul" label={t("discover.themes")} trackClassName="gap-4">
            {categories.map((c) => (
              <li key={c.id} className="w-[7.5rem] md:w-40">
                <CollectionCard
                  href={`/categoria/${c.slug}`}
                  slug={c.slug}
                  title={c.name}
                  coverPath={c.cover_path}
                  coverAlt={c.cover_alt}
                  caption={t("plurals.stories", { count: c.published_stories })}
                  sizes="(min-width: 768px) 160px, 120px"
                />
              </li>
            ))}
          </Carousel>
        </section>
      )}

      {seriesShelf.length > 0 && (
        <section className="space-y-4" aria-labelledby="series-title">
          <h2 id="series-title" className="font-serif text-3xl text-cream">
            {t("discover.series")}
          </h2>
          <Carousel as="ul" label={t("discover.series")} trackClassName="gap-4">
            {seriesShelf.map((sr) => (
              <li key={sr.id} className="w-36 md:w-44">
                <CollectionCard
                  href={`/serie/${sr.slug}`}
                  slug={sr.slug}
                  title={sr.title}
                  coverPath={sr.cover_path}
                  coverAlt={sr.cover_alt}
                  caption={t("plurals.parts", { count: sr.published_stories })}
                  subcaption={
                    sr.owner ? (sr.owner.kind === "couple" ? t("series.withCouple", { name: sr.owner.name }) : t("series.withCharacter", { name: sr.owner.name })) : null
                  }
                  sizes="(min-width: 768px) 176px, 144px"
                />
              </li>
            ))}
          </Carousel>
        </section>
      )}

      <section className="space-y-6">
        <div className="flex items-end justify-between gap-4">
          <h2 className="font-serif text-3xl text-cream">{t("discover.title")}</h2>
          {all.length > 0 && (
            <Link href="/buscar" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm text-rose hover:underline">
              {t("discover.seeAll")} <Icon name="arrow-right" className="size-4" />
            </Link>
          )}
        </div>

        {origins.length > 1 && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label={t("discover.filterOrigin")}>
            {origins.map((o) => (
              <Link
                key={o.code}
                href={hrefWith({ origem: origem === o.code ? undefined : o.code, representacao, intensidade, estilo })}
                scroll={false}
                aria-current={origem === o.code ? "true" : undefined}
                className={`inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose ${
                  origem === o.code ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70"
                }`}
              >
                <span aria-hidden>{countryFlag(o.code)}</span>
                {formatCountry(o.code, t.locale)}
              </Link>
            ))}
          </div>
        )}

        {showRepresentations && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label={t("discover.filterRepresentation")}>
            {representations.map((tg) => (
              <Chip key={tg.slug} href={hrefWith({ origem, representacao: representacao === tg.slug ? undefined : tg.slug, intensidade, estilo })} active={representacao === tg.slug}>
                {tg.name}
              </Chip>
            ))}
          </div>
        )}

        {intensities.length > 0 && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label={t("discover.filterIntensity")}>
            {intensities.map((tg) => (
              <IntensityChip key={tg.slug} tag={tg} href={hrefWith({ origem, representacao, intensidade: intensidade === tg.slug ? undefined : tg.slug, estilo })} active={intensidade === tg.slug} />
            ))}
          </div>
        )}

        {styles.length > 0 && (
          <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0" role="group" aria-label={t("discover.filterStyle")}>
            {styles.map((tg) => (
              <Chip key={tg.slug} href={hrefWith({ origem, representacao, intensidade, estilo: estilo === tg.slug ? undefined : tg.slug })} active={estilo === tg.slug}>
                {tg.name}
              </Chip>
            ))}
          </div>
        )}

        {all.length > 0 && (
          <div className="no-scrollbar -mx-4 flex items-center gap-2.5 overflow-x-auto px-4 md:mx-0 md:flex-wrap md:px-0">
            {hasAlwaysFree ? (
              <Link
                href="/buscar?gratis=1"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-lilac/60 px-3 py-1 text-xs text-lilac transition hover:bg-lilac/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-lilac"
              >
                <Icon name="unlock" className="size-4" /> {t("common.free")}
              </Link>
            ) : freeStory && (
              <Link
                href="/buscar?gratis=1"
                className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border border-amber/60 px-3 py-1 text-xs text-amber transition hover:bg-amber/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber"
              >
                <Icon name="gift" className="size-4" /> {t("common.freeMonth")}
              </Link>
            )}
            <Link href="/buscar" className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2 py-1.5 text-sm text-rose hover:underline">
              {t("discover.moreFilters")} <Icon name="arrow-right" className="size-4" />
            </Link>
          </div>
        )}

        {filtered.length === 0 && (
          <div className="space-y-4 rounded-xl border border-line/60 bg-plum px-5 py-8 text-center">
            <p className="text-muted">
              {hasFilter ? t("discover.noMatch") : showLanguageNotes ? t("language.emptyDiscover", { language: languageName }) : t("discover.comingSoon")}
            </p>
            {hasFilter && (
              <Link href="/" className={buttonStyles.outline}>
                {t("common.clearFilters")}
              </Link>
            )}
            {!hasFilter && showLanguageNotes && (
              <div className="space-y-2">
                <p className="text-xs font-semibold tracking-widest text-muted">{t("language.seeOther")}</p>
                <LanguageSwitcherSlot variant="list" className="flex justify-center" />
              </div>
            )}
          </div>
        )}

        {filtered.length > 0 && (
          <div className="space-y-4">
            {!viewer?.hasPremium && (
              <p className="text-sm leading-relaxed text-muted">
                <span className="mr-1.5 inline-block align-[-3px]">
                  <Icon name="lock" className="size-4" />
                </span>
                {hasAlwaysFree ? t("discover.freePlanNoteAlways") : t("discover.freePlanNote")}{" "}
                <Link href="/assinatura" className="whitespace-nowrap font-semibold text-amber hover:underline">
                  {t("discover.premiumLink")}
                </Link>
              </p>
            )}
            <StoryGrid>
              {listed.map((s) => (
                <StoryCard key={s.id} story={s} locked={locked(s)} />
              ))}
            </StoryGrid>
            {/* Idioma com poucas histórias traduzidas ainda: avisa e deixa trocar de idioma. */}
            {showLanguageNotes && all.length < 4 && (
              <div className="space-y-3 rounded-xl border border-line/60 bg-plum px-5 py-5 text-center">
                <p className="text-sm text-muted">{t("language.fewStories", { language: languageName })}</p>
                <div className="space-y-2">
                  <p className="text-xs font-semibold tracking-widest text-muted">{t("language.seeOther")}</p>
                  <LanguageSwitcherSlot variant="list" className="flex justify-center" />
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
