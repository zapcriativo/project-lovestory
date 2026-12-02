import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { accessContext, getLibraryEntry, getProgress, getStoryBySlug, requireViewer } from "@/lib/data";
import { chapterState } from "@/lib/access";
import { createClient } from "@/lib/supabase/server";
import { parseStoryText } from "@/lib/story-text";
import { StoryBody, type ResolvedAsset } from "@/components/story-body";
import { ReaderProgress } from "@/components/reader-progress";
import { AudioPlayer } from "@/components/audio-player";
import { AmbientToggle } from "@/components/ambient-toggle";
import { buttonStyles, cx, Icon } from "@/components/ui";

export async function generateMetadata({ params }: PageProps<"/ler/[slug]/[n]">): Promise<Metadata> {
  const { slug, n } = await params;
  const data = await getStoryBySlug(slug);
  const chapter = data?.chapters.find((c) => c.number === Number(n));
  return { title: chapter ? `${chapter.title} · ${data?.story.title}` : "Leitura" };
}

const SIGNED_URL_TTL = 60 * 60; // 1h

export default async function ReaderPage({ params }: PageProps<"/ler/[slug]/[n]">) {
  const { slug, n } = await params;
  const number = Number(n);
  if (!Number.isInteger(number) || number < 1) notFound();

  const viewer = await requireViewer();
  const data = await getStoryBySlug(slug);
  if (!data) notFound();
  const { story, chapters } = data;
  const chapter = chapters.find((c) => c.number === number);
  if (!chapter) notFound();

  const [via, progress] = await Promise.all([getLibraryEntry(viewer.id, story.id!), getProgress(viewer.id, story.id!)]);
  const ctx = accessContext(viewer, story, via);
  if (chapterState(chapter, ctx) !== "readable") redirect(`/historia/${slug}`);

  const supabase = await createClient();
  const [{ data: content }, { data: assets }] = await Promise.all([
    supabase.from("chapter_contents").select("body").eq("chapter_id", chapter.id).maybeSingle(),
    supabase.from("chapter_assets").select("*").eq("chapter_id", chapter.id),
  ]);
  // O RLS é a palavra final: sem texto, sem leitura.
  if (!content) redirect(`/historia/${slug}`);

  const media = supabase.storage.from("chapter-media");
  const paths = [...(assets ?? []).map((a) => a.path), ...(chapter.narration_path ? [chapter.narration_path] : [])];
  const { data: signed } = paths.length ? await media.createSignedUrls(paths, SIGNED_URL_TTL) : { data: [] };
  const urlFor = (path: string) => signed?.find((s) => s.path === path)?.signedUrl ?? null;

  const resolved: Record<string, ResolvedAsset> = {};
  for (const a of assets ?? []) {
    const url = urlFor(a.path);
    if (url) resolved[a.id] = { kind: a.kind, url, caption: a.caption };
  }
  const narrationUrl = chapter.narration_path ? urlFor(chapter.narration_path) : null;
  const ambient = (assets ?? []).find((a) => a.kind === "ambient");
  const ambientUrl = ambient ? urlFor(ambient.path) : null;

  const prev = chapters.find((c) => c.number === number - 1);
  const next = chapters.find((c) => c.number === number + 1);
  const nextState = next ? chapterState(next, ctx) : null;
  const initialPosition = progress?.chapter_id === chapter.id ? Number(progress.position) : 0;
  const total = story.total_chapters ?? chapters.length;

  return (
    <article className="mx-auto max-w-3xl pt-4">
      <ReaderProgress
        storyId={story.id!}
        chapterId={chapter.id}
        chapterNumber={number}
        totalChapters={total}
        initialPosition={initialPosition}
        header={
          <Link href={`/historia/${slug}`} className="min-w-0">
            <p className="truncate font-medium text-cream">{story.title}</p>
            <p className="text-xs text-muted">
              Capítulo {number} de {total}
            </p>
          </Link>
        }
      />

      <h1 className="mb-8 mt-6 font-serif text-4xl leading-tight text-cream md:text-5xl">{chapter.title}</h1>

      {(narrationUrl || ambientUrl) && (
        <div className="mb-8 space-y-3">
          {narrationUrl && <AudioPlayer src={narrationUrl} label="Ouvir narração do capítulo" />}
          {ambientUrl && <AmbientToggle src={ambientUrl} />}
        </div>
      )}

      <div data-reader-body className="prose-reader font-serif text-lg text-cream/95 md:text-[1.2rem]">
        <StoryBody blocks={parseStoryText(content.body)} assets={resolved} />
      </div>

      <nav className="mt-12 flex items-center justify-between gap-3 border-t border-line/60 pt-6" aria-label="Capítulos">
        {prev ? (
          <Link href={`/ler/${slug}/${prev.number}`} className={buttonStyles.outline}>
            <Icon name="arrow-left" /> <span className="hidden sm:inline">Capítulo anterior</span>
            <span className="sm:hidden">Anterior</span>
          </Link>
        ) : (
          <span className={cx(buttonStyles.outline, "pointer-events-none opacity-40")}>
            <Icon name="arrow-left" /> <span className="hidden sm:inline">Capítulo anterior</span>
          </span>
        )}

        {next && nextState === "readable" ? (
          <Link href={`/ler/${slug}/${next.number}`} className={buttonStyles.primary}>
            Próximo capítulo <Icon name="arrow-right" />
          </Link>
        ) : next ? (
          <Link href={`/historia/${slug}`} className={buttonStyles.primary}>
            {nextState === "upcoming" ? "Próximo sai segunda, 19h" : nextState === "premium_locked" ? "Continuar com Premium" : "Acompanhar novelinha"}
            <Icon name={nextState === "upcoming" ? "bell" : "lock"} />
          </Link>
        ) : (
          <Link href="/descobrir" className={buttonStyles.primary}>
            Fim da temporada · Descobrir mais
          </Link>
        )}
      </nav>
    </article>
  );
}
