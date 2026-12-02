import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getTags } from "@/lib/data";
import { isoToBrtInput } from "@/lib/datetime";
import { formatReleaseDate } from "@/lib/format";
import { veniceEnabled } from "@/lib/venice/client";
import { addChapter, deleteStory, scheduleSeason } from "@/lib/actions/admin";
import { StoryCover } from "@/components/story-cover";
import { buttonStyles, FormMessage } from "@/components/ui";
import { StoryForm } from "../story-form";
import { CoverPanel } from "./cover-panel";

export const metadata: Metadata = { title: "Editar novelinha" };

export default async function EditStoryPage({ params, searchParams }: PageProps<"/admin/historias/[id]">) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  if (!z.uuid().safeParse(id).success) notFound();

  const supabase = await createClient();
  const [{ data: story }, { data: chapters }, { data: storyTags }, tags] = await Promise.all([
    supabase.from("stories").select("*").eq("id", id).maybeSingle(),
    supabase.from("chapters").select("id, number, title, publish_at, word_count, narration_path").eq("story_id", id).order("number"),
    supabase.from("story_tags").select("tag_id").eq("story_id", id),
    getTags(),
  ]);
  if (!story) notFound();

  const now = new Date();

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl text-cream">{story.title}</h1>
        {story.status === "published" && (
          <Link href={`/historia/${story.slug}`} className={buttonStyles.ghost}>
            Ver no app
          </Link>
        )}
      </div>

      {sp.ok === "agendada" && <FormMessage success="Temporada agendada: estreia + segundas às 19h." />}
      {sp.erro === "estreia" && <FormMessage error="Defina a data de estreia antes de agendar a temporada." />}

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <StoryForm
          tags={tags}
          values={{
            id: story.id,
            title: story.title,
            slug: story.slug,
            tagline: story.tagline ?? "",
            synopsis: story.synopsis,
            cover_alt: story.cover_alt ?? "",
            tier: story.tier,
            status: story.status,
            featured: story.featured,
            premiere_at: isoToBrtInput(story.premiere_at),
            total_chapters: story.total_chapters,
            tagIds: (storyTags ?? []).map((t) => t.tag_id),
          }}
        />
        <aside className="space-y-4">
          <StoryCover story={story} sizes="320px" className="ring-1 ring-line" />
          <CoverPanel storyId={story.id} initialBrief={story.cover_brief ?? ""} veniceEnabled={veniceEnabled()} />
        </aside>
      </div>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-2xl text-cream">Capítulos</h2>
          <div className="flex gap-2">
            <form action={scheduleSeason}>
              <input type="hidden" name="id" value={story.id} />
              <button type="submit" className={buttonStyles.outline} title="Capítulo 1 na estreia, os demais às segundas 19h">
                Agendar temporada
              </button>
            </form>
            <form action={addChapter}>
              <input type="hidden" name="id" value={story.id} />
              <button type="submit" className={buttonStyles.primary}>
                Novo capítulo
              </button>
            </form>
          </div>
        </div>
        <ol className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60">
          {(chapters ?? []).length === 0 && <li className="px-4 py-6 text-center text-muted">Nenhum capítulo ainda.</li>}
          {(chapters ?? []).map((c) => {
            const published = c.publish_at && new Date(c.publish_at) <= now;
            return (
              <li key={c.id}>
                <Link href={`/admin/historias/${story.id}/capitulos/${c.number}`} className="flex items-center gap-4 px-4 py-3 hover:bg-wine">
                  <span className="w-8 text-muted">{c.number}.</span>
                  <span className="flex-1 text-cream">{c.title}</span>
                  <span className="hidden text-xs text-muted sm:inline">{c.word_count} palavras{c.narration_path ? " · narração" : ""}</span>
                  <span className={published ? "text-xs text-rose" : "text-xs text-muted"}>
                    {c.publish_at ? `${published ? "Publicado" : "Agendado"} · ${formatReleaseDate(c.publish_at)}` : "Sem data"}
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <form action={deleteStory} className="border-t border-line/60 pt-6">
        <input type="hidden" name="id" value={story.id} />
        <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
          Excluir novelinha (apaga capítulos, progresso e bibliotecas)
        </button>
      </form>
    </div>
  );
}
