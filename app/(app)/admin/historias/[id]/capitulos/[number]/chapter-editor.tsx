"use client";

import { useActionState, useState } from "react";
import { saveChapter } from "@/lib/actions/admin";
import { countWords, parseStoryText } from "@/lib/story-text";
import { StoryBody, type ResolvedAsset } from "@/components/story-body";
import { buttonStyles, cx, Field, FormMessage } from "@/components/ui";

type Asset = { id: string; kind: ResolvedAsset["kind"]; url: string; caption: string | null };

export function ChapterEditor({
  storyId,
  chapterId,
  title,
  publishAt,
  body: initialBody,
  assets,
}: {
  storyId: string;
  chapterId: string;
  title: string;
  publishAt: string;
  body: string;
  assets: Asset[];
}) {
  const [state, action, pending] = useActionState(saveChapter, null);
  const [body, setBody] = useState(initialBody);
  const [preview, setPreview] = useState(false);
  const words = countWords(body);
  const resolved: Record<string, ResolvedAsset> = Object.fromEntries(assets.map((a) => [a.id, { kind: a.kind, url: a.url, caption: a.caption }]));

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="chapter_id" value={chapterId} />
      <input type="hidden" name="story_id" value={storyId} />
      <div className="grid gap-4 md:grid-cols-[1fr_240px]">
        <Field label="Título do capítulo" name="title" defaultValue={title} required />
        <Field label="Publicação (Brasília)" name="publish_at" type="datetime-local" defaultValue={publishAt} />
      </div>

      <div className="flex items-center justify-between">
        <div className="flex gap-1 rounded-lg bg-plum p-1 text-sm">
          <button type="button" onClick={() => setPreview(false)} className={cx("rounded-md px-3 py-1", !preview && "bg-wine-soft text-cream")}>
            Escrever
          </button>
          <button type="button" onClick={() => setPreview(true)} className={cx("rounded-md px-3 py-1", preview && "bg-wine-soft text-cream")}>
            Prévia
          </button>
        </div>
        <span className={cx("text-xs", words >= 800 && words <= 1200 ? "text-rose" : "text-muted")}>{words} palavras (meta: 800–1.200)</span>
      </div>

      <textarea
        name="body"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={24}
        hidden={preview}
        className="w-full rounded-lg border border-line bg-plum px-4 py-3 font-serif text-lg leading-relaxed text-cream focus:border-rose focus:outline-none"
        placeholder={"Parágrafos separados por linha em branco.\n\n*itálico*  **negrito**\n\n---  (troca de cena)\n\n{{asset:<id>}}  (imagem ou áudio de cena)"}
      />
      {preview && (
        <div className="prose-reader max-h-[70vh] overflow-y-auto rounded-lg border border-line bg-night px-6 py-5 font-serif text-lg text-cream/95">
          <StoryBody blocks={parseStoryText(body)} assets={resolved} />
        </div>
      )}

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : "Salvar capítulo"}
      </button>
    </form>
  );
}
