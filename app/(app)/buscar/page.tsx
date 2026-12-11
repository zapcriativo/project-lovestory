import type { Metadata } from "next";
import Link from "next/link";
import { getCatalog, getCategories, getCharacters, getOrigins, getSeriesFilterOptions, getTags } from "@/lib/data";
import { countryFlag, isCountryCode } from "@/lib/format";
import { formatCountry, formatLanguageName, upper } from "@/lib/i18n/format";
import { DEFAULT_LANGUAGE } from "@/lib/constants";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { getT } from "@/lib/i18n/server";
import type { MessageKey } from "@/lib/i18n/translate";
import { Carousel } from "@/components/carousel";
import { parseSeriesParam } from "@/lib/series";
import { CharacterCircle } from "@/components/character-avatar";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { buttonStyles, Chip, Icon } from "@/components/ui";
import { AGE_FILTER_MAX, AGE_FILTER_MIN, AUDIENCE_MIN_AGES, CATALOG_FILTER_PARAMS, ERA_MESSAGE_KEYS, ERA_ORDER, parsePeriodFilters, setPeriodFilterParams, type AudienceMinAge, type Era, type PeriodFilters } from "@/lib/eras";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.search") };
}

const kindKeys = {
  representation: "search.kindRepresentation",
  style: "search.kindStyle",
  intensity: "search.kindIntensity",
} as const;

export default async function SearchPage({ searchParams }: PageProps<"/buscar">) {
  const t = await getT();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const selected = typeof sp.tags === "string" ? sp.tags.split(",").filter(Boolean) : [];
  const selectedChars = typeof sp.personagens === "string" ? sp.personagens.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 12) : [];
  const selectedCats = typeof sp.categorias === "string" ? sp.categorias.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 10) : [];
  const selectedSeries = parseSeriesParam(sp.series);
  const origin = typeof sp.origem === "string" && isCountryCode(sp.origem.toUpperCase()) ? sp.origem.toUpperCase() : undefined;
  // Único filtro de acesso: "Grátis" (?gratis=1) = o que se lê inteiro sem assinar — a grátis do mês vigente
  // e as sempre grátis. São duas consultas (o catálogo filtra uma coisa por vez), unidas sem repetir.
  const freeNow = sp.gratis === "1" ? "1" : undefined;
  // Idioma do site: só entram histórias (e temas, tags, personagens) que existem nele.
  const lang = t.locale;
  // Filtros novos (idade média, público-alvo, época): só o que é válido.
  const period = parsePeriodFilters(sp);
  const periodEras = period.eras ?? [];
  const base = { q, tags: selected, characters: selectedChars, origin, categories: selectedCats, series: selectedSeries, lang, ...period };

  const [tags, characters, origins, categories, seriesOptions, stories] = await Promise.all([
    getTags(lang),
    // Só protagonistas (personagens de apoio não viram filtro), como no Descobrir.
    getCharacters({ protagonistsOnly: true, lang, excludeAnonymousOnly: true }),
    getOrigins({ protagonistsOnly: true, lang }),
    getCategories(lang),
    getSeriesFilterOptions(lang),
    freeNow
      ? Promise.all([getCatalog({ ...base, freeNow: true }), getCatalog({ ...base, alwaysFree: true })]).then(([month, always]) => {
          const ids = new Set(month.map((s) => s.id));
          return [...month, ...always.filter((s) => !ids.has(s.id))];
        })
      : getCatalog(base),
  ]);

  const href = (patch: { tags?: string[]; personagens?: string[]; categorias?: string[]; series?: string[]; origem?: string | null; gratis?: string; period?: PeriodFilters }) => {
    const next = { tags: selected, personagens: selectedChars, categorias: selectedCats, series: selectedSeries, origem: origin ?? null, gratis: freeNow, period, ...patch };
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (next.personagens?.length) p.set("personagens", next.personagens.join(","));
    if (next.origem) p.set("origem", next.origem);
    if (next.categorias?.length) p.set("categorias", next.categorias.join(","));
    if (next.series?.length) p.set("series", next.series.join(","));
    if (next.tags?.length) p.set("tags", next.tags.join(","));
    if (next.gratis) p.set("gratis", next.gratis);
    setPeriodFilterParams(p, next.period);
    const s = p.toString();
    return s ? `/buscar?${s}` : "/buscar";
  };
  const hasPeriod = period.ageMin !== undefined || period.ageMax !== undefined || !!period.audience || periodEras.length > 0;
  const hasFilters = Boolean(q || selected.length || selectedChars.length || selectedCats.length || selectedSeries.length || origin || freeNow || hasPeriod);
  const toggleChar = (slug: string) => (selectedChars.includes(slug) ? selectedChars.filter((s) => s !== slug) : [...selectedChars, slug]);
  const toggleCat = (slug: string) => (selectedCats.includes(slug) ? selectedCats.filter((s) => s !== slug) : [...selectedCats, slug]);
  const toggleSeries = (slug: string) => (selectedSeries.includes(slug) ? selectedSeries.filter((s) => s !== slug) : [...selectedSeries, slug]);
  const toggleEra = (era: Era): Era[] => (periodEras.includes(era) ? periodEras.filter((e) => e !== era) : ERA_ORDER.filter((e) => e === era || periodEras.includes(e)));
  const toggleTag = (slug: string) => (selected.includes(slug) ? selected.filter((s) => s !== slug) : [...selected, slug]);

  return (
    <div className="space-y-8 pt-6">
      <h1 className="font-serif text-4xl text-cream">{t("search.title")}</h1>

      <form action="/buscar" className="relative">
        {selected.length > 0 && <input type="hidden" name="tags" value={selected.join(",")} />}
        {selectedChars.length > 0 && <input type="hidden" name="personagens" value={selectedChars.join(",")} />}
        {selectedCats.length > 0 && <input type="hidden" name="categorias" value={selectedCats.join(",")} />}
        {selectedSeries.length > 0 && <input type="hidden" name="series" value={selectedSeries.join(",")} />}
        {origin && <input type="hidden" name="origem" value={origin} />}
        {freeNow && <input type="hidden" name="gratis" value={freeNow} />}
        <PeriodHidden period={period} only={["audience", "eras", "ages"]} />
        <Icon name="search" className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-muted" />
        <input
          type="search"
          name="q"
          defaultValue={q}
          placeholder={t("search.placeholder")}
          aria-label={t("search.ariaLabel")}
          className="w-full rounded-xl border border-line bg-plum py-3.5 pl-12 pr-4 text-cream placeholder:text-muted/60 focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
        />
      </form>

      <div className="space-y-4">
        {characters.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-widest text-muted">{t("search.characters")}</p>
            <Carousel label={t("search.characters")} trackClassName="gap-2">
              {characters.map((c) => (
                <CharacterCircle key={c.id} character={c} href={href({ personagens: toggleChar(c.slug) })} active={selectedChars.includes(c.slug)} />
              ))}
            </Carousel>
          </div>
        )}
        {(categories.length > 0 || selectedCats.length > 0) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold tracking-widest text-muted">{t("search.themes")}</p>
              {selectedCats.length > 0 && (
                <Link href={href({ categorias: [] })} scroll={false} className="text-xs text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose">
                  {t("search.clearThemes")}
                </Link>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => (
                <Chip key={c.slug} href={href({ categorias: toggleCat(c.slug) })} active={selectedCats.includes(c.slug)}>
                  {c.name}
                </Chip>
              ))}
              {/* Tema da URL que não está na lista (ex.: link antigo): fica visível para poder ser tirado. */}
              {selectedCats
                .filter((slug) => !categories.some((c) => c.slug === slug))
                .map((slug) => (
                  <Chip key={slug} href={href({ categorias: toggleCat(slug) })} active>
                    {slug}
                  </Chip>
                ))}
            </div>
          </div>
        )}
        {(seriesOptions.length > 0 || selectedSeries.length > 0) && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs font-semibold tracking-widest text-muted">{t("search.series")}</p>
              {selectedSeries.length > 0 && (
                <Link href={href({ series: [] })} scroll={false} className="text-xs text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose">
                  {t("search.clearSeries")}
                </Link>
              )}
            </div>
            <Carousel label={t("search.series")} trackClassName="gap-2 md:flex-wrap md:overflow-visible">
              {seriesOptions.map((sr) => (
                <Chip key={sr.slug} href={href({ series: toggleSeries(sr.slug) })} active={selectedSeries.includes(sr.slug)}>
                  {sr.title} <span className="opacity-70">({sr.count})</span>
                </Chip>
              ))}
              {/* Série da URL que não está na lista (link antigo, despublicada): fica visível para poder ser tirada. */}
              {selectedSeries
                .filter((slug) => !seriesOptions.some((sr) => sr.slug === slug))
                .map((slug) => (
                  <Chip key={slug} href={href({ series: toggleSeries(slug) })} active>
                    {slug}
                  </Chip>
                ))}
            </Carousel>
          </div>
        )}
        {origins.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-widest text-muted">{t("search.origin")}</p>
            <div className="flex flex-wrap gap-2">
              {origins.map((o) => (
                <Chip key={o.code} href={href({ origem: origin === o.code ? null : o.code })} active={origin === o.code}>
                  <span aria-hidden>{countryFlag(o.code)}</span> {formatCountry(o.code, t.locale)}
                </Chip>
              ))}
            </div>
          </div>
        )}
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-muted">{t("search.ages")}</p>
          <form action="/buscar" className="flex flex-wrap items-end gap-3">
            {q && <input type="hidden" name="q" value={q} />}
            {selectedChars.length > 0 && <input type="hidden" name="personagens" value={selectedChars.join(",")} />}
            {origin && <input type="hidden" name="origem" value={origin} />}
            {selectedCats.length > 0 && <input type="hidden" name="categorias" value={selectedCats.join(",")} />}
            {selectedSeries.length > 0 && <input type="hidden" name="series" value={selectedSeries.join(",")} />}
            {selected.length > 0 && <input type="hidden" name="tags" value={selected.join(",")} />}
            {freeNow && <input type="hidden" name="gratis" value={freeNow} />}
            <PeriodHidden period={period} only={["audience", "eras"]} />
            {(["ageMin", "ageMax"] as const).map((key) => (
              <label key={key} className="block space-y-1">
                <span className="text-xs text-muted">{t(key === "ageMin" ? "search.ageMin" : "search.ageMax")}</span>
                <input
                  type="number"
                  inputMode="numeric"
                  name={CATALOG_FILTER_PARAMS[key]}
                  min={AGE_FILTER_MIN}
                  max={AGE_FILTER_MAX}
                  step={1}
                  defaultValue={period[key] ?? ""}
                  className="w-24 rounded-lg border border-line bg-plum px-3 py-2 text-cream focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
                />
              </label>
            ))}
            <button type="submit" className={buttonStyles.outline}>
              {t("search.ageApply")}
            </button>
            {(period.ageMin !== undefined || period.ageMax !== undefined) && (
              <Link
                href={href({ period: { ...period, ageMin: undefined, ageMax: undefined } })}
                scroll={false}
                className="pb-2 text-xs text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose"
              >
                {t("search.ageClear")}
              </Link>
            )}
          </form>
          <p className="text-xs text-muted">{t("search.ageHint", { min: AGE_FILTER_MIN, max: AGE_FILTER_MAX })}</p>
        </div>
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-muted">{t("search.audience")}</p>
          <div className="flex flex-wrap gap-2">
            {AUDIENCE_MIN_AGES.map((age: AudienceMinAge) => (
              <Chip
                key={age}
                href={href({ period: { ...period, audience: period.audience === age ? undefined : age } })}
                active={period.audience === age}
                title={t("search.audienceTitle", { age })}
              >
                {t("search.audienceOption", { age })}
              </Chip>
            ))}
          </div>
          <p className="text-xs text-muted">{t("search.audienceNote")}</p>
        </div>
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold tracking-widest text-muted" id="filter-eras">
              {t("search.eras")}
            </p>
            {periodEras.length > 0 && (
              <Link
                href={href({ period: { ...period, eras: undefined } })}
                scroll={false}
                className="text-xs text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose"
              >
                {t("search.clearEras")}
              </Link>
            )}
          </div>
          <div className="flex flex-wrap gap-2" role="group" aria-labelledby="filter-eras">
            {ERA_ORDER.map((era) => (
              <Chip
                key={era}
                href={href({ period: { ...period, eras: toggleEra(era) } })}
                active={periodEras.includes(era)}
                title={t(`eraHints.${era}` as MessageKey)}
              >
                {t(ERA_MESSAGE_KEYS[era] as MessageKey)}
              </Chip>
            ))}
          </div>
        </div>
        {(Object.keys(kindKeys) as (keyof typeof kindKeys)[]).map((kind) => (
          <div key={kind} className="space-y-2">
            <p className="text-xs font-semibold tracking-widest text-muted">{upper(t(kindKeys[kind]), t.locale)}</p>
            <div className="flex flex-wrap gap-2">
              {tags
                .filter((t) => t.kind === kind)
                .map((t) => (
                  <Chip key={t.slug} href={href({ tags: toggleTag(t.slug) })} active={selected.includes(t.slug)}>
                    {t.name}
                  </Chip>
                ))}
            </div>
          </div>
        ))}
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-muted">{t("search.access")}</p>
          <div className="flex flex-wrap gap-2">
            <Chip href={href({ gratis: freeNow ? undefined : "1" })} active={!!freeNow}>
              <span className="inline-flex items-center gap-1.5">
                <Icon name="unlock" className="size-4" /> {t("common.free")}
              </span>
            </Chip>
          </div>
          <p className="text-xs text-muted">{t("search.accessNote")}</p>
        </div>
      </div>

      <p className="text-sm text-muted" aria-live="polite">
        {t("plurals.stories", { count: stories.length })}
      </p>
      {stories.length ? (
        <StoryGrid>
          {stories.map((s) => (
            <StoryCard key={s.id} story={s} locked={s.access.level !== "full"} />
          ))}
        </StoryGrid>
      ) : (
        <div className="space-y-4 rounded-xl border border-line/60 bg-plum px-5 py-8 text-center">
          <p className="text-muted">
            {freeNow && !q && !selected.length && !selectedChars.length && !selectedCats.length && !selectedSeries.length && !origin && !hasPeriod
              ? t("search.emptyFree")
              : hasFilters
                ? t("search.emptyFilters")
                : t("search.emptyNone")}
          </p>
          {hasFilters && (
            <Link href="/buscar" className={buttonStyles.outline}>
              {t("common.clearFilters")}
            </Link>
          )}
          {/* Idioma ainda com poucas histórias: sugere ver em outro. */}
          {lang !== DEFAULT_LANGUAGE && !hasFilters && (
            <div className="space-y-2">
              <p className="text-xs text-muted">{t("language.fewStories", { language: formatLanguageName(lang, lang) })}</p>
              <LanguageSwitcherSlot variant="list" className="flex justify-center" />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Campos escondidos dos filtros novos, para os formulários (busca por texto e idade) não perderem o que já está ativo. */
function PeriodHidden({ period, only }: { period: PeriodFilters; only: ("ages" | "audience" | "eras")[] }) {
  return (
    <>
      {only.includes("ages") && period.ageMin !== undefined && <input type="hidden" name={CATALOG_FILTER_PARAMS.ageMin} value={period.ageMin} />}
      {only.includes("ages") && period.ageMax !== undefined && <input type="hidden" name={CATALOG_FILTER_PARAMS.ageMax} value={period.ageMax} />}
      {only.includes("audience") && period.audience && <input type="hidden" name={CATALOG_FILTER_PARAMS.audience} value={period.audience} />}
      {only.includes("eras") && period.eras?.length ? <input type="hidden" name={CATALOG_FILTER_PARAMS.eras} value={period.eras.join(",")} /> : null}
    </>
  );
}
