import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCategoryBySlug, requireViewer } from "@/lib/data";
import { StoryCard, StoryGrid } from "@/components/story-card";
import { StoryCover } from "@/components/story-cover";
import { Badge, buttonStyles, Icon } from "@/components/ui";
import { LanguageGap } from "@/components/language-gap";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata({ params }: PageProps<"/categoria/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const t = await getT();
  const data = await getCategoryBySlug(slug, t.locale);
  return { title: data?.category.name ?? t("meta.themeFallback") };
}

export default async function CategoryPage({ params }: PageProps<"/categoria/[slug]">) {
  const { slug } = await params;
  const t = await getT();
  const viewer = await requireViewer();
  const data = await getCategoryBySlug(slug, t.locale);
  if (!data) {
    // O tema existe, mas ainda não tem história neste idioma: explica em vez de dar 404.
    const original = await getCategoryBySlug(slug);
    if (!original) notFound();
    return <LanguageGap title={original.category.name} kind="category" />;
  }
  const { category, stories } = data;

  return (
    <div className="space-y-10 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> {t("common.back")}
      </Link>

      {viewer.isAdmin && !category.published && (
        <p className="flex flex-wrap items-center gap-2 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          <Badge tone="amber">Admin</Badge> Rascunho: só admins veem esta página.
          <Link href={`/admin/categorias/${category.id}`} className="font-semibold underline-offset-2 hover:underline">
            Editar
          </Link>
        </p>
      )}

      <header className="flex flex-col items-center gap-6 text-center md:flex-row md:items-start md:gap-10 md:text-left">
        <div className="w-36 shrink-0 md:w-48">
          <StoryCover
            story={{ slug: category.slug, title: category.name, cover_path: category.cover_path, cover_alt: category.cover_alt }}
            priority
            sizes="(min-width: 768px) 192px, 144px"
            showTitle={false}
            className="shadow-2xl shadow-black/50 ring-1 ring-line/60"
          />
        </div>
        <div className="min-w-0 flex-1 space-y-3">
          <p className="text-xs font-semibold tracking-[0.2em] text-rose">{t("category.eyebrow")}</p>
          <h1 className="font-serif text-4xl leading-tight text-cream md:text-5xl">{category.name}</h1>
          {category.description && (
            <p className="mx-auto max-w-2xl whitespace-pre-line leading-relaxed text-muted md:mx-0">{category.description}</p>
          )}
          <p className="text-sm text-cream/90">{t("plurals.stories", { count: stories.length })}</p>
        </div>
      </header>

      <section className="space-y-4" aria-labelledby="category-stories-title">
        <h2 id="category-stories-title" className="font-serif text-2xl text-cream">
          {t("category.storiesTitle")}
        </h2>
        {stories.length === 0 ? (
          <div className="space-y-4 rounded-xl border border-line/60 bg-plum px-5 py-8 text-center">
            <p className="text-muted">{t("category.empty")}</p>
            <Link href="/descobrir" className={buttonStyles.outline}>
              {t("category.seeOthers")}
            </Link>
          </div>
        ) : (
          <StoryGrid>
            {stories.map((s) => (
              <StoryCard key={s.id} story={s} locked={s.access.level !== "full"} />
            ))}
          </StoryGrid>
        )}
      </section>
    </div>
  );
}
