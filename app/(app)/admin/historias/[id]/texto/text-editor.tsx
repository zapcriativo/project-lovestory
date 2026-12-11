"use client";

import { useActionState, useEffect, useState } from "react";
import { saveStoryText } from "@/lib/actions/admin";
import { saveTranslationText } from "@/lib/actions/translations";
import { savedTranslationMessage } from "@/components/admin-translations";
import type { FormState } from "@/lib/actions/auth";
import { countWords, minutesForWords, parseStoryText, sampleCut } from "@/lib/story-text";
import { StoryBody, type ResolvedAsset } from "@/components/story-body";
import { buttonStyles, cx, FormMessage } from "@/components/ui";
import { RegenerateText } from "./regenerate-text";

type View = "write" | "preview" | "sample";

const views: [View, string][] = [
  ["write", "Escrever"],
  ["preview", "Prévia"],
  ["sample", "Amostra grátis"],
];

/** Editor do texto único da história, com prévia (como a leitora Premium vê) e a amostra grátis (~25%, sem mídia). */
export function TextEditor({
  storyId,
  body: initialBody,
  assets,
  hasNarration,
  translation,
}: {
  storyId: string;
  body: string;
  assets: Record<string, ResolvedAsset>;
  hasNarration: boolean;
  /** Edita o texto TRADUZIDO desse idioma (mesmos blocos do original) em vez do original. */
  translation?: { language: string; name: string };
}) {
  const saveTranslated = async (_prev: FormState, formData: FormData): Promise<FormState> => {
    if (!translation) return null;
    const r = await saveTranslationText(storyId, translation.language, String(formData.get("body") ?? ""));
    return r.ok ? { success: savedTranslationMessage(r) } : { error: r.error };
  };
  const [state, action, pending] = useActionState(translation ? saveTranslated : saveStoryText, null);
  const [body, setBody] = useState(initialBody);
  const [savedBody, setSavedBody] = useState(initialBody);
  const [view, setView] = useState<View>("write");
  const words = countWords(body);
  const sample = sampleCut(body);
  const dirty = body !== savedBody;

  // Texto novo vindo do servidor (ex.: "Desfazer" + router.refresh): o editor passa a mostrá-lo.
  const [lastInitial, setLastInitial] = useState(initialBody);
  if (initialBody !== lastInitial) {
    setLastInitial(initialBody);
    setBody(initialBody);
    setSavedBody(initialBody);
  }

  // Depois de salvar com sucesso, o texto atual vira a referência ("sem alterações").
  const [lastState, setLastState] = useState(state);
  if (state !== lastState) {
    setLastState(state);
    if (state?.success) setSavedBody(body);
  }

  // Avisa antes de sair com alterações não salvas.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  return (
    <div className="space-y-4">
    {!translation && <RegenerateText storyId={storyId} dirty={dirty} />}
    <form action={action} className="space-y-4">
      <input type="hidden" name="story_id" value={storyId} />

      <div className="sticky top-16 z-10 -mx-4 flex flex-wrap items-center justify-between gap-3 border-b border-line/50 bg-night/90 px-4 py-3 backdrop-blur md:mx-0 md:rounded-xl md:border md:px-3">
        <div className="flex gap-1 rounded-lg bg-plum p-1 text-sm" role="group" aria-label="Modo de visualização">
          {views.map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setView(key)}
              aria-pressed={view === key}
              className={cx("rounded-md px-3 py-1.5 transition", view === key ? "bg-wine-soft text-cream" : "text-muted hover:text-cream")}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs text-muted" aria-live="polite">
            {dirty ? "Alterações não salvas" : "Salvo"}
          </span>
          <button type="submit" disabled={pending || !dirty} className={cx(buttonStyles.primary, "py-2")}>
            {pending ? "Salvando…" : translation ? `Salvar tradução (${translation.name})` : "Salvar texto"}
          </button>
        </div>
      </div>

      <p className="text-xs text-muted">
        {words.toLocaleString("pt-BR")} palavras · ~{minutesForWords(words)} min · amostra grátis: {countWords(sample.sample).toLocaleString("pt-BR")} palavras (
        {Math.round(sample.ratio * 100)}%)
      </p>

      <label className={cx("block", view !== "write" && "hidden")}>
        <span className="sr-only">{translation ? `Texto da história em ${translation.name}` : "Texto da história"}</span>
        <textarea
          name="body"
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={28}
          className="w-full rounded-lg border border-line bg-plum px-4 py-3 font-serif text-lg leading-relaxed text-cream focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30"
          placeholder={"Parágrafos separados por linha em branco.\n\n*itálico*  **negrito**\n\n---  (troca de cena)\n\n{{asset:<id>}}  (imagem ou áudio de cena)"}
        />
      </label>
      {view !== "write" && (
        <div className="space-y-2">
          {view === "sample" && (
            <p className="text-xs text-muted">É isto que a conta grátis lê: o começo do texto, cortado em fim de parágrafo, sem imagens nem áudio.</p>
          )}
          <div className="prose-reader max-h-[70vh] overflow-y-auto rounded-lg border border-line bg-night px-5 py-5 font-serif text-lg text-cream/95 md:px-8">
            {body.trim() ? (
              <StoryBody blocks={parseStoryText(view === "sample" ? sample.sample : body)} assets={view === "sample" ? {} : assets} />
            ) : (
              <p className="font-sans text-sm text-muted">Nada escrito ainda.</p>
            )}
          </div>
        </div>
      )}

      <FormMessage error={state?.error} success={state?.success} />
      {state?.success && translation && (
        <p className="text-xs text-amber">A narração deste idioma não muda sozinha: renarre em “Gerar narração em outros idiomas” (seção Vozes) para sincronizar o modo ouvir.</p>
      )}
      {state?.success && hasNarration && !translation && (
        <p className="text-xs text-amber">Mudou o texto? A narração atual não muda sozinha: renarre na página da história (seção Vozes).</p>
      )}
    </form>
    </div>
  );
}
