import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getAdminCategory } from "@/lib/data";
import { deleteCategory, removeCategoryCover, uploadCategoryCover } from "@/lib/actions/admin-categories";
import { AdminCoverPanel } from "@/components/admin-cover-panel";
import { AdminDeleteForm } from "@/components/admin-delete-form";
import { StoryCover } from "@/components/story-cover";
import { storyPublishState } from "@/components/story-meta";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { CategoryForm } from "../category-form";
import { TaxonomyTranslationsPanel } from "@/components/admin-taxonomy-panel";

export const metadata: Metadata = { title: "Editar categoria" };

export default async function EditCategoryPage({ params }: PageProps<"/admin/categorias/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const data = await getAdminCategory(id);
  if (!data) notFound();
  const { category: c, stories } = data;
  const now = new Date();
  const visible = c.published && (c.published_stories ?? 0) > 0;

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <Link href="/admin/categorias" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
            <Icon name="arrow-left" className="size-4" /> Categorias
          </Link>
          <h1 className="font-serif text-3xl text-cream">{c.name}</h1>
        </div>
        <Link href={`/categoria/${c.slug}`} className={buttonStyles.ghost}>
          {visible ? "Ver no app" : "Prévia no app"} <Icon name="arrow-right" className="size-4" />
        </Link>
      </div>

      {!visible && (
        <p className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          {!c.published
            ? "Rascunho: as leitoras não veem esta categoria."
            : "Publicada, mas sem nenhuma história lançada: as leitoras só a veem quando houver ao menos uma."}
        </p>
      )}

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <CategoryForm
          values={{
            id: c.id,
            name: c.name,
            slug: c.slug,
            description: c.description,
            cover_alt: c.cover_alt ?? "",
            brief_theme: c.brief_theme,
            brief_context: c.brief_context,
            published: c.published,
            sort_order: c.sort_order,
          }}
        />
        <aside className="space-y-4">
          <StoryCover
            story={{ slug: c.slug, title: c.name, cover_path: c.cover_path, cover_alt: c.cover_alt }}
            sizes="320px"
            className="ring-1 ring-line"
          />
          <AdminCoverPanel idField="category_id" id={c.id} hasCover={Boolean(c.cover_path)} uploadAction={uploadCategoryCover} removeAction={removeCategoryCover} />
        </aside>
      </div>

      <section className="space-y-3" aria-labelledby="cat-stories-title">
        <h2 id="cat-stories-title" className="font-serif text-2xl text-cream">
          Histórias nesta categoria
        </h2>
        {stories.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma história ainda. Marque a categoria na edição da história (ou ao gerar com IA).</p>
        ) : (
          <ul className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60">
            {stories.map((s) => {
              const state = storyPublishState(s.status, s.publish_at, now);
              return (
                <li key={s.id}>
                  <Link href={`/admin/historias/${s.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-wine">
                    <span className="min-w-0 truncate text-cream">{s.title}</span>
                    <Badge tone={state.state === "live" ? "rose" : "muted"}>{state.label}</Badge>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <TaxonomyTranslationsPanel kind="category" id={c.id} />

      <AdminDeleteForm
        action={deleteCategory}
        id={c.id}
        label="Excluir categoria (as histórias ficam, só saem do tema)"
        confirmMessage={`Excluir a categoria “${c.name}”? As histórias não são apagadas, só deixam de ter este tema. Não dá para desfazer.`}
      />
    </div>
  );
}
