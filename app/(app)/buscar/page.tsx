import type { Metadata } from "next";
import Link from "next/link";
import { getCatalog, getCategories, getCharacters, getOrigins, getTags, requireViewer } from "@/lib/data";
import { countryFlag, isCountryCode } from "@/lib/format";
import { formatCountry, formatLanguageName, upper } from "@/lib/i18n/format";
import { DEFAULT_LANGUAGE } from "@/lib/constants";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { getT } from "@/lib/i18n/server";
import { CharacterCircle } from "@/components/character-avatar";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { buttonStyles, Chip, Icon } from "@/components/ui";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.search") };
}

const kindKeys = {
  representation: "search.kindRepresentation",
  style: "search.kindStyle",
  intensity: "search.kindIntensity",
} as const;

export default async function SearchPage({ searchParams }: PageProps<"/buscar">) {
  await requireViewer();
  const t = await getT();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const selected = typeof sp.tags === "string" ? sp.tags.split(",").filter(Boolean) : [];
  const selectedChars = typeof sp.personagens === "string" ? sp.personagens.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 12) : [];
  const selectedCats = typeof sp.categorias === "string" ? sp.categorias.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 10) : [];
  const origin = typeof sp.origem === "string" && isCountryCode(sp.origem.toUpperCase()) ? sp.origem.toUpperCase() : undefined;
  // Único filtro de acesso: "Grátis" (?gratis=1) = o que se lê inteiro sem assinar — a grátis do mês vigente
  // e as sempre grátis. São duas consultas (o catálogo filtra uma coisa por vez), unidas sem repetir.
  const freeNow = sp.gratis === "1" ? "1" : undefined;
  // Idioma do site: só entram histórias (e temas, tags, personagens) que existem nele.
  const lang = t.locale;
  const base = { q, tags: selected, characters: selectedChars, origin, categories: selectedCats, lang };

  const [tags, characters, origins, categories, stories] = await Promise.all([
    getTags(lang),
    // Só protagonistas (personagens de apoio não viram filtro), como no Descobrir.
    getCharacters({ protagonistsOnly: true, lang }),
    getOrigins({ protagonistsOnly: true, lang }),
    getCategories(lang),
    freeNow
      ? Promise.all([getCatalog({ ...base, freeNow: true }), getCatalog({ ...base, alwaysFree: true })]).then(([month, always]) => {
          const ids = new Set(month.map((s) => s.id));
          return [...month, ...always.filter((s) => !ids.has(s.id))];
        })
      : getCatalog(base),
  ]);

  const href = (patch: { tags?: string[]; personagens?: string[]; categorias?: string[]; origem?: string | null; gratis?: string }) => {
    const next = { tags: selected, personagens: selectedChars, categorias: selectedCats, origem: origin ?? null, gratis: freeNow, ...patch };
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (next.personagens?.length) p.set("personagens", next.personagens.join(","));
    if (next.origem) p.set("origem", next.origem);
    if (next.categorias?.length) p.set("categorias", next.categorias.join(","));
    if (next.tags?.length) p.set("tags", next.tags.join(","));
    if (next.gratis) p.set("gratis", next.gratis);
    const s = p.toString();
    return s ? `/buscar?${s}` : "/buscar";
  };
  const hasFilters = Boolean(q || selected.length || selectedChars.length || selectedCats.length || origin || freeNow);
  const toggleChar = (slug: string) => (selectedChars.includes(slug) ? selectedChars.filter((s) => s !== slug) : [...selectedChars, slug]);
  const toggleCat = (slug: string) => (selectedCats.includes(slug) ? selectedCats.filter((s) => s !== slug) : [...selectedCats, slug]);
  const toggleTag = (slug: string) => (selected.includes(slug) ? selected.filter((s) => s !== slug) : [...selected, slug]);

  return (
    <div className="space-y-8 pt-6">
      <h1 className="font-serif text-4xl text-cream">{t("search.title")}</h1>

      <form action="/buscar" className="relative">
        {selected.length > 0 && <input type="hidden" name="tags" value={selected.join(",")} />}
        {selectedChars.length > 0 && <input type="hidden" name="personagens" value={selectedChars.join(",")} />}
        {selectedCats.length > 0 && <input type="hidden" name="categorias" value={selectedCats.join(",")} />}
        {origin && <input type="hidden" name="origem" value={origin} />}
        {freeNow && <input type="hidden" name="gratis" value={freeNow} />}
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
            <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 pt-1 md:mx-0 md:flex-wrap md:px-0">
              {characters.map((c) => (
                <CharacterCircle key={c.id} character={c} href={href({ personagens: toggleChar(c.slug) })} active={selectedChars.includes(c.slug)} />
              ))}
            </div>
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
            {freeNow && !q && !selected.length && !selectedChars.length && !selectedCats.length && !origin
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
