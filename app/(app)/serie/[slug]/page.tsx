import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getSeriesBySlug, requireViewer, type CatalogStory } from "@/lib/data";
import { CharacterAvatar } from "@/components/character-avatar";
import { StoryCover } from "@/components/story-cover";
import { freeKind, freeRing } from "@/components/story-meta";
import { DurationPill, FreeBadge, IntensityFlames } from "@/components/story-badges";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { LanguageGap } from "@/components/language-gap";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata({ params }: PageProps<"/serie/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const t = await getT();
  const data = await getSeriesBySlug(slug, t.locale);
  return { title: data?.series.title ?? t("meta.seriesFallback") };
}

export default async function SeriesPage({ params }: PageProps<"/serie/[slug]">) {
  const { slug } = await params;
  const t = await getT();
  const viewer = await requireViewer();
  const data = await getSeriesBySlug(slug, t.locale);
  if (!data) {
    // A série existe, mas ainda não tem parte neste idioma: explica em vez de dar 404.
    const original = await getSeriesBySlug(slug);
    if (!original) notFound();
    return <LanguageGap title={original.series.title} kind="series" />;
  }
  const { series, parts, total } = data;
  const first = parts[0]?.story;

  return (
    <div className="space-y-10 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> {t("common.back")}
      </Link>

      {viewer.isAdmin && !series.published && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          <Badge tone="amber">Admin</Badge> Rascunho: só admins veem esta página.
          <Link href={`/admin/series/${series.id}`} className="font-semibold underline-offset-2 hover:underline">
            Editar
          </Link>
        </p>
      )}

      <header className="grid gap-8 md:grid-cols-[minmax(0,240px)_1fr] md:gap-10">
        <div className="mx-auto w-full max-w-[200px] md:max-w-[240px]">
          <StoryCover
            story={{ slug: series.slug, title: series.title, cover_path: series.cover_path, cover_alt: series.cover_alt }}
            priority
            sizes="(min-width: 768px) 240px, 200px"
            showTitle={false}
            className="shadow-2xl shadow-black/50 ring-1 ring-line/60"
          />
        </div>
        <div className="space-y-4 text-center md:text-left">
          <p className="text-xs font-semibold tracking-[0.2em] text-rose">{t("series.eyebrow")}</p>
          <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{series.title}</h1>
          {series.synopsis && (
            <p className="mx-auto max-w-2xl whitespace-pre-line leading-relaxed text-muted md:mx-0">{series.synopsis}</p>
          )}
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3 md:justify-start">
            <span className="text-sm text-cream/90">
              {t("plurals.parts", { count: total })}
              <span className="text-muted"> · {t("series.partsNote")}</span>
            </span>
            {series.owner && (
              <Link
                href={`/personagem/${series.owner.slug}`}
                className="inline-flex items-center gap-2 rounded-full border border-line py-1 pl-1 pr-3 text-sm text-cream transition hover:border-rose/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose"
              >
                <CharacterAvatar character={series.owner} size="sm" className="!size-7 text-[10px]" />
                {series.owner.kind === "couple" ? t("series.withCouple", { name: series.owner.name }) : t("series.withCharacter", { name: series.owner.name })}
              </Link>
            )}
          </div>
          {first && (
            <div className="flex justify-center pt-1 md:justify-start">
              <Link href={`/historia/${first.slug}`} className={buttonStyles.primary}>
                <Icon name="book" /> {t("series.startPart1")}
              </Link>
            </div>
          )}
        </div>
      </header>

      <section className="space-y-4" aria-labelledby="parts-title">
        <h2 id="parts-title" className="font-serif text-2xl text-cream">
          {t("series.partsTitle")}
        </h2>
        {parts.length === 0 ? (
          <p className="rounded-xl border border-line/60 bg-plum px-5 py-8 text-center text-muted">
            {t("series.empty")}
          </p>
        ) : (
          <ol className="space-y-3">
            {parts.map(({ part, story }) => (
              <li key={story.id}>
                <PartRow part={part} story={story} />
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

async function PartRow({ part, story }: { part: number; story: CatalogStory }) {
  const t = await getT();
  const free = freeKind(story) !== null;
  const locked = story.access.level !== "full";
  const blurb = story.tagline || story.synopsis;
  return (
    <Link
      href={`/historia/${story.slug}`}
      className="group flex gap-4 rounded-xl border border-line/60 bg-plum p-3 transition hover:border-rose/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose md:p-4"
    >
      <div className="w-20 shrink-0 md:w-24">
        <StoryCover story={story} showTitle={false} sizes="96px" className={freeRing(story) ?? "ring-1 ring-line/60"} />
      </div>
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-xs font-semibold tracking-[0.2em] text-rose">{t("series.partLabel", { part })}</p>
        <h3 className="font-serif text-xl leading-snug text-cream group-hover:text-rose md:text-2xl">{story.title}</h3>
        {blurb && <p className="line-clamp-2 text-sm leading-relaxed text-muted">{blurb}</p>}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5">
          <DurationPill story={story} narrated={story.has_narration} />
          <IntensityFlames tags={story.tags} size="xs" />
          {free && <FreeBadge story={story} />}
          {locked && !free && (
            <span className="inline-flex items-center gap-1 text-xs text-muted">
              <Icon name="lock" className="size-3.5" /> {t("common.sampleFree")}
            </span>
          )}
        </div>
      </div>
      <Icon name="arrow-right" className="mt-1 hidden size-4 shrink-0 self-center text-muted sm:block" />
    </Link>
  );
}
