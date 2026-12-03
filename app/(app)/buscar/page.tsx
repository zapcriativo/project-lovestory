import type { Metadata } from "next";
import Link from "next/link";
import { getCatalog, getCharacters, getOrigins, getTags, requireViewer } from "@/lib/data";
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
  const origin = typeof sp.origem === "string" && isCountryCode(sp.origem.toUpperCase()) ? sp.origem.toUpperCase() : undefined;
  // Sem planos por história nem "em andamento": o único filtro de acesso é a grátis do mês.
  const freeNow = sp.gratis === "1" ? "1" : undefined;

  const [tags, characters, origins, stories] = await Promise.all([
    getTags(),
    getCharacters(),
    getOrigins(),
    getCatalog({ q, tags: selected, freeNow: freeNow === "1", characters: selectedChars, origin }),
  ]);

  const href = (patch: { tags?: string[]; personagens?: string[]; origem?: string | null; gratis?: string }) => {
    const next = { tags: selected, personagens: selectedChars, origem: origin ?? null, gratis: freeNow, ...patch };
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (next.personagens?.length) p.set("personagens", next.personagens.join(","));
    if (next.origem) p.set("origem", next.origem);
    if (next.tags?.length) p.set("tags", next.tags.join(","));
    if (next.gratis) p.set("gratis", next.gratis);
    const s = p.toString();
    return s ? `/buscar?${s}` : "/buscar";
  };
  const hasFilters = Boolean(q || selected.length || selectedChars.length || origin || freeNow);
  const toggleChar = (slug: string) => (selectedChars.includes(slug) ? selectedChars.filter((s) => s !== slug) : [...selectedChars, slug]);
  const toggleTag = (slug: string) => (selected.includes(slug) ? selected.filter((s) => s !== slug) : [...selected, slug]);

  return (
    <div className="space-y-8 pt-6">
      <h1 className="font-serif text-4xl text-cream">Buscar histórias</h1>

      <form action="/buscar" className="relative">
        {selected.length > 0 && <input type="hidden" name="tags" value={selected.join(",")} />}
        {selectedChars.length > 0 && <input type="hidden" name="personagens" value={selectedChars.join(",")} />}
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
                <Icon name="gift" className="size-4" /> Grátis do mês
              </span>
            </Chip>
          </div>
          <p className="text-xs text-muted">A grátis do mês fica inteira, com narração, para todas as contas. As demais: amostra grátis ou Premium.</p>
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
            {freeNow && !q && !selected.length && !selectedChars.length && !origin
              ? "Não há grátis do mês agora. Volte no começo do próximo mês."
              : "Nada encontrado. Tente tirar algum filtro."}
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
