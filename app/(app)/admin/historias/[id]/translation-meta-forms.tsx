"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveTranslationMeta } from "@/lib/actions/translations";
import { buttonStyles, Field, FormMessage, inputStyles } from "@/components/ui";

export type MetaValues = { title: string; tagline: string; synopsis: string; coverAlt: string };
export type MetaLanguage = { code: string; name: string; values: MetaValues; hasRow: boolean };

/** Título, chamada, sinopse e texto alternativo da capa em cada idioma ativo (o original fica no formulário acima). */
export function TranslationMetaForms({ storyId, original, languages }: { storyId: string; original: MetaValues; languages: MetaLanguage[] }) {
  if (languages.length === 0) return null;
  return (
    <section aria-labelledby="meta-i18n-title" className="space-y-3">
      <div className="space-y-1">
        <h3 id="meta-i18n-title" className="font-serif text-xl text-cream">
          Título, chamada e sinopse por idioma
        </h3>
        <p className="text-xs text-muted">A IA preenche ao traduzir; aqui você corrige à mão. Campo vazio mostra o do idioma original.</p>
      </div>
      <div className="space-y-2">
        {languages.map((l) => (
          <MetaForm key={l.code} storyId={storyId} language={l} original={original} />
        ))}
      </div>
    </section>
  );
}

function MetaForm({ storyId, language, original }: { storyId: string; language: MetaLanguage; original: MetaValues }) {
  const router = useRouter();
  const [values, setValues] = useState(language.values);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();
  const set = (key: keyof MetaValues) => (e: { target: { value: string } }) => setValues({ ...values, [key]: e.target.value });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    start(async () => {
      const r = await saveTranslationMeta(storyId, language.code, values);
      if (r.ok) {
        setMessage({ success: "Salvo." });
        router.refresh();
      } else setMessage({ error: r.error });
    });
  }

  return (
    <details className="rounded-xl border border-line/60 bg-plum/60 p-4" open={language.hasRow && !language.values.title ? true : undefined}>
      <summary className="cursor-pointer text-sm font-semibold text-cream">
        {language.name} <span className="font-normal text-muted">· {language.code}{language.values.title ? ` · ${language.values.title}` : " · sem título traduzido"}</span>
      </summary>
      <form onSubmit={submit} className="mt-4 space-y-4">
        <Field label={`Título (${language.name})`} value={values.title} onChange={set("title")} required maxLength={200} placeholder={original.title} />
        <Field label="Chamada" value={values.tagline} onChange={set("tagline")} maxLength={300} placeholder={original.tagline} />
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Sinopse</span>
          <textarea value={values.synopsis} onChange={set("synopsis")} rows={4} maxLength={4000} placeholder={original.synopsis} className={inputStyles} />
        </label>
        <Field label="Texto alternativo da capa" value={values.coverAlt} onChange={set("coverAlt")} maxLength={500} placeholder={original.coverAlt} />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={buttonStyles.outline}>
            {pending ? "Salvando…" : `Salvar ${language.name}`}
          </button>
          <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
        </div>
      </form>
    </details>
  );
}
