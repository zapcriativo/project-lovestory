import type { Metadata } from "next";
import { getCatalog, getTags, requireViewer } from "@/lib/data";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { Chip, Icon } from "@/components/ui";

export const metadata: Metadata = { title: "Buscar" };

const kindLabels = { representation: "Representação", style: "Estilo", intensity: "Intensidade" } as const;

export default async function SearchPage({ searchParams }: PageProps<"/buscar">) {
  await requireViewer();
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 80) : "";
  const selected = typeof sp.tags === "string" ? sp.tags.split(",").filter(Boolean) : [];
  const tier = sp.plano === "free" || sp.plano === "premium" ? sp.plano : undefined;
  const status = sp.status === "ongoing" || sp.status === "complete" ? sp.status : undefined;

  const [tags, stories] = await Promise.all([getTags(), getCatalog({ q, tags: selected, tier, status })]);

  const href = (patch: { tags?: string[]; plano?: string; status?: string }) => {
    const next = { tags: selected, plano: tier, status, ...patch };
    const p = new URLSearchParams();
    if (q) p.set("q", q);
    if (next.tags?.length) p.set("tags", next.tags.join(","));
    if (next.plano) p.set("plano", next.plano);
    if (next.status) p.set("status", next.status);
    const s = p.toString();
    return s ? `/buscar?${s}` : "/buscar";
  };
  const toggleTag = (slug: string) => (selected.includes(slug) ? selected.filter((s) => s !== slug) : [...selected, slug]);

  return (
    <div className="space-y-8 pt-6">
      <h1 className="font-serif text-4xl text-cream">Buscar novelinhas</h1>

      <form action="/buscar" className="relative">
        {selected.length > 0 && <input type="hidden" name="tags" value={selected.join(",")} />}
        {tier && <input type="hidden" name="plano" value={tier} />}
        {status && <input type="hidden" name="status" value={status} />}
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
          <p className="text-xs font-semibold tracking-widest text-muted">PUBLICAÇÃO</p>
          <div className="flex flex-wrap gap-2">
            <Chip href={href({ plano: tier === "free" ? undefined : "free" })} active={tier === "free"}>
              Grátis
            </Chip>
            <Chip href={href({ plano: tier === "premium" ? undefined : "premium" })} active={tier === "premium"}>
              Premium
            </Chip>
            <Chip href={href({ status: status === "ongoing" ? undefined : "ongoing" })} active={status === "ongoing"}>
              Em andamento
            </Chip>
            <Chip href={href({ status: status === "complete" ? undefined : "complete" })} active={status === "complete"}>
              Completas
            </Chip>
          </div>
        </div>
      </div>

      <p className="text-sm text-muted" aria-live="polite">
        {stories.length} {stories.length === 1 ? "novelinha" : "novelinhas"}
      </p>
      {stories.length ? (
        <StoryGrid>
          {stories.map((s) => (
            <StoryCard key={s.id} story={s} />
          ))}
        </StoryGrid>
      ) : (
        <p className="rounded-xl border border-line/60 bg-plum px-5 py-8 text-center text-muted">Nada encontrado. Tente tirar algum filtro.</p>
      )}
    </div>
  );
}
