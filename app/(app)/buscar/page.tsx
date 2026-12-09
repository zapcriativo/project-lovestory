import type { Metadata } from "next";
import Link from "next/link";
import { getCatalog, getCategories, getCharacters, getOrigins, getTags, requireViewer } from "@/lib/data";
import { countryFlag, countryLabel, isCountryCode } from "@/lib/format";
import { CharacterCircle } from "@/components/character-avatar";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { buttonStyles, Chip, Icon } from "@/components/ui";

export const metadata: Metadata = { title: "Buscar" };

const kindLabels = { representation: "Representação", style: "Estilo", intensity: "Intensidade" } as const;

export default async function SearchPage({ searchParams }: PageProps<"/buscar">) {
  await requireViewer();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const selected = typeof sp.tags === "string" ? sp.tags.split(",").filter(Boolean) : [];
  const selectedChars = typeof sp.personagens === "string" ? sp.personagens.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 12) : [];
  const selectedCats = typeof sp.categorias === "string" ? sp.categorias.split(",").filter((x) => /^[a-z0-9-]{1,80}$/.test(x)).slice(0, 10) : [];
  const origin = typeof sp.origem === "string" && isCountryCode(sp.origem.toUpperCase()) ? sp.origem.toUpperCase() : undefined;
  // Único filtro de acesso: "Grátis" (?gratis=1) = o que se lê inteiro sem assinar — a grátis do mês vigente
  // e as sempre grátis. São duas consultas (o catálogo filtra uma coisa por vez), unidas sem repetir.
  const freeNow = sp.gratis === "1" ? "1" : undefined;
  const base = { q, tags: selected, characters: selectedChars, origin, categories: selectedCats };

  const [tags, characters, origins, categories, stories] = await Promise.all([
    getTags(),
    // Só protagonistas (personagens de apoio não viram filtro), como no Descobrir.
    getCharacters({ protagonistsOnly: true }),
    getOrigins({ protagonistsOnly: true }),
    getCategories(),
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
      <h1 className="font-serif text-4xl text-cream">Buscar histórias</h1>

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
          placeholder="Título, cidade, clima…"
          aria-label="Buscar por título ou sinopse"
          className="w-full rounded-xl border border-line bg-plum py-3.5 pl-12 pr-4 text-cream placeholder:text-muted/60 focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
        />
      </form>

      <div className="space-y-4">
        {characters.length > 0 && (
          <div className="space-y-2">
            <p className="text-xs font-semibold tracking-widest text-muted">PERSONAGENS</p>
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
              <p className="text-xs font-semibold tracking-widest text-muted">TEMAS</p>
              {selectedCats.length > 0 && (
                <Link href={href({ categorias: [] })} scroll={false} className="text-xs text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose">
                  Limpar temas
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
            <p className="text-xs font-semibold tracking-widest text-muted">ORIGEM</p>
            <div className="flex flex-wrap gap-2">
              {origins.map((o) => (
                <Chip key={o.code} href={href({ origem: origin === o.code ? null : o.code })} active={origin === o.code}>
                  <span aria-hidden>{countryFlag(o.code)}</span> {countryLabel(o.code)}
                </Chip>
              ))}
            </div>
          </div>
        )}
        {(Object.keys(kindLabels) as (keyof typeof kindLabels)[]).map((kind) => (
          <div key={kind} className="space-y-2">
            <p className="text-xs font-semibold tracking-widest text-muted">{kindLabels[kind].toUpperCase()}</p>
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
          <p className="text-xs font-semibold tracking-widest text-muted">ACESSO</p>
          <div className="flex flex-wrap gap-2">
            <Chip href={href({ gratis: freeNow ? undefined : "1" })} active={!!freeNow}>
              <span className="inline-flex items-center gap-1.5">
                <Icon name="unlock" className="size-4" /> Grátis
              </span>
            </Chip>
          </div>
          <p className="text-xs text-muted">
            Grátis: inteiras, com narração, para todas as contas (as marcadas como Grátis e a grátis do mês). As demais: amostra grátis ou Premium.
          </p>
        </div>
      </div>

      <p className="text-sm text-muted" aria-live="polite">
        {stories.length} {stories.length === 1 ? "história" : "histórias"}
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
              ? "Nenhuma história grátis agora. Volte em breve."
              : hasFilters
                ? "Nada encontrado. Tente tirar algum filtro."
                : "Ainda não há histórias publicadas. Volte em breve."}
          </p>
          {hasFilters && (
            <Link href="/buscar" className={buttonStyles.outline}>
              Limpar filtros
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
