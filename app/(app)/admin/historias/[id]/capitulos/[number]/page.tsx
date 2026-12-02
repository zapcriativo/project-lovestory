import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isoToBrtInput } from "@/lib/datetime";
import { deleteChapter, deleteChapterAsset, removeNarration } from "@/lib/actions/admin";
import { AudioPlayer } from "@/components/audio-player";
import { Icon } from "@/components/ui";
import { ChapterEditor } from "./chapter-editor";
import { MediaUpload } from "./media-upload";

export const metadata: Metadata = { title: "Editar capítulo" };

export default async function EditChapterPage({ params }: PageProps<"/admin/historias/[id]/capitulos/[number]">) {
  const { id, number } = await params;
  if (!z.uuid().safeParse(id).success || !/^\d+$/.test(number)) notFound();

  const supabase = await createClient();
  const { data: chapter } = await supabase
    .from("chapters")
    .select("*, stories(title, total_chapters), chapter_contents(body)")
    .eq("story_id", id)
    .eq("number", Number(number))
    .maybeSingle();
  if (!chapter) notFound();

  const { data: assets } = await supabase.from("chapter_assets").select("*").eq("chapter_id", chapter.id).order("created_at");
  const paths = [...(assets ?? []).map((a) => a.path), ...(chapter.narration_path ? [chapter.narration_path] : [])];
  const { data: signed } = paths.length ? await supabase.storage.from("chapter-media").createSignedUrls(paths, 3600) : { data: [] };
  const urlFor = (p: string) => signed?.find((s) => s.path === p)?.signedUrl ?? "";

  const content = chapter.chapter_contents as unknown as { body: string } | { body: string }[] | null;
  const body = Array.isArray(content) ? (content[0]?.body ?? "") : (content?.body ?? "");
  const story = chapter.stories as unknown as { title: string; total_chapters: number };

  return (
    <div className="space-y-8">
      <Link href={`/admin/historias/${id}`} className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> {story.title}
      </Link>
      <h1 className="font-serif text-3xl text-cream">
        Capítulo {chapter.number} <span className="text-muted">de {story.total_chapters}</span>
      </h1>

      <div className="grid gap-8 lg:grid-cols-[1fr_320px]">
        <ChapterEditor
          storyId={id}
          chapterId={chapter.id}
          title={chapter.title}
          publishAt={isoToBrtInput(chapter.publish_at)}
          body={body}
          assets={(assets ?? []).map((a) => ({ id: a.id, kind: a.kind, url: urlFor(a.path), caption: a.caption }))}
        />

        <aside className="space-y-6">
          <section className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 className="text-sm font-semibold text-cream">Narração do capítulo</h2>
            {chapter.narration_path ? (
              <>
                <AudioPlayer src={urlFor(chapter.narration_path)} label="Narração" compact />
                <form action={removeNarration}>
                  <input type="hidden" name="chapter_id" value={chapter.id} />
                  <button type="submit" className="text-xs text-muted hover:text-rose">
                    Remover narração
                  </button>
                </form>
              </>
            ) : (
              <p className="text-xs text-muted">Sem narração. Envie um áudio (MP3, M4A, OGG…).</p>
            )}
            <MediaUpload chapterId={chapter.id} purpose="narration" />
          </section>

          <section className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 className="text-sm font-semibold text-cream">Som ambiente</h2>
            {(assets ?? [])
              .filter((a) => a.kind === "ambient")
              .map((a) => (
                <div key={a.id} className="space-y-1">
                  <AudioPlayer src={urlFor(a.path)} label="Som ambiente" compact />
                  <form action={deleteChapterAsset}>
                    <input type="hidden" name="asset_id" value={a.id} />
                    <button type="submit" className="text-xs text-muted hover:text-rose">
                      Remover som ambiente
                    </button>
                  </form>
                </div>
              ))}
            {!(assets ?? []).some((a) => a.kind === "ambient") && (
              <p className="text-xs text-muted">Toca em loop, baixinho, quando a leitora liga no topo do capítulo.</p>
            )}
            <MediaUpload chapterId={chapter.id} purpose="ambient" />
          </section>

          <section className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 className="text-sm font-semibold text-cream">Imagens e áudios de cena</h2>
            <p className="text-xs text-muted">
              Depois de enviar, cole o código <code className="text-rose">{"{{asset:…}}"}</code> numa linha própria do texto.
            </p>
            <MediaUpload chapterId={chapter.id} purpose="image" />
            <MediaUpload chapterId={chapter.id} purpose="audio" />
            <ul className="space-y-2">
              {(assets ?? []).filter((a) => a.kind !== "ambient").map((a) => (
                <li key={a.id} className="space-y-1 rounded-lg border border-line/50 p-2 text-xs">
                  <p className="text-cream">
                    {a.kind === "image" ? "Imagem" : "Áudio"}
                    {a.caption ? ` · ${a.caption}` : ""}
                  </p>
                  <code className="block select-all break-all text-rose">{`{{asset:${a.id}}}`}</code>
                  <form action={deleteChapterAsset}>
                    <input type="hidden" name="asset_id" value={a.id} />
                    <button type="submit" className="text-muted hover:text-rose">
                      Excluir
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>

          <form action={deleteChapter}>
            <input type="hidden" name="chapter_id" value={chapter.id} />
            <input type="hidden" name="story_id" value={id} />
            <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
              Excluir capítulo
            </button>
          </form>
        </aside>
      </div>
    </div>
  );
}
