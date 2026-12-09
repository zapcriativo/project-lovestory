import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getAdminCharacters, getAdminSeriesDetail } from "@/lib/data";
import { deleteSeries, removeSeriesCover, uploadSeriesCover } from "@/lib/actions/admin-series";
import { AdminCoverPanel } from "@/components/admin-cover-panel";
import { AdminDeleteForm } from "@/components/admin-delete-form";
import { StoryCover } from "@/components/story-cover";
import { storyPublishState } from "@/components/story-meta";
import { buttonStyles, Icon } from "@/components/ui";
import { SeriesForm } from "../series-form";
import { TaxonomyTranslationsPanel } from "@/components/admin-taxonomy-panel";
import { SeriesStoriesManager, type SeriesStoryRow } from "../series-stories-manager";

export const metadata: Metadata = { title: "Editar série" };

export default async function EditSeriesPage({ params }: PageProps<"/admin/series/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [data, characters] = await Promise.all([getAdminSeriesDetail(id), getAdminCharacters()]);
  if (!data) notFound();
  const { series: s, stories, availableStories } = data;

  const now = new Date();
  const row = (x: { id: string; title: string; status: string; publish_at: string | null }): SeriesStoryRow => {
    const state = storyPublishState(x.status, x.publish_at, now);
    return { id: x.id, title: x.title, stateLabel: state.label, live: state.state === "live" };
  };
  const launched = stories.filter((x) => storyPublishState(x.status, x.publish_at, now).state === "live").length;
  const visible = s.published && launched > 0;

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Link href="/admin/series" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
            <Icon name="arrow-left" className="size-4" /> Séries
          </Link>
          <h1 className="font-serif text-3xl text-cream">{s.title}</h1>
        </div>
        <Link href={`/serie/${s.slug}`} className={buttonStyles.ghost}>
          {visible ? "Ver no app" : "Prévia no app"} <Icon name="arrow-right" className="size-4" />
        </Link>
      </div>

      {!visible && (
        <p className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          {!s.published
            ? "Rascunho: as leitoras não veem esta série."
            : "Publicada, mas sem nenhuma história lançada: as leitoras só a veem quando houver ao menos uma parte no ar."}
        </p>
      )}

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <SeriesForm
          owners={characters.map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status }))}
          values={{
            id: s.id,
            title: s.title,
            slug: s.slug,
            synopsis: s.synopsis,
            cover_alt: s.cover_alt ?? "",
            character_id: s.character_id ?? "",
            published: s.published,
            sort_order: s.sort_order,
          }}
        />
        <aside className="space-y-4">
          <StoryCover story={{ slug: s.slug, title: s.title, cover_path: s.cover_path, cover_alt: s.cover_alt }} sizes="320px" className="ring-1 ring-line" />
          <AdminCoverPanel idField="series_id" id={s.id} hasCover={Boolean(s.cover_path)} uploadAction={uploadSeriesCover} removeAction={removeSeriesCover} />
        </aside>
      </div>

      <SeriesStoriesManager seriesId={s.id} stories={stories.map((x) => row({ id: x.story_id, ...x }))} available={availableStories.map(row)} />

      <TaxonomyTranslationsPanel kind="series" id={s.id} />

      <AdminDeleteForm
        action={deleteSeries}
        id={s.id}
        label="Excluir série (as histórias ficam, soltas)"
        confirmMessage={`Excluir a série “${s.title}”? As histórias não são apagadas, só deixam de formar uma série. Não dá para desfazer.`}
      />
    </div>
  );
}
