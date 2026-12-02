"use client";

import { useActionState } from "react";
import { saveStory } from "@/lib/actions/admin";
import { buttonStyles, Field, FormMessage } from "@/components/ui";
import type { TagRow } from "@/lib/data";

const kindLabels = { representation: "Representação", style: "Estilo", intensity: "Intensidade" } as const;

export type StoryFormValues = {
  id?: string;
  title: string;
  slug: string;
  tagline: string;
  synopsis: string;
  cover_alt: string;
  tier: "free" | "premium";
  status: "draft" | "published";
  featured: boolean;
  premiere_at: string; // datetime-local em Brasília
  total_chapters: number;
  tagIds: string[];
};

function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function StoryForm({ values, tags }: { values: StoryFormValues; tags: TagRow[] }) {
  const [state, action, pending] = useActionState(saveStory, null);

  return (
    <form action={action} className="space-y-5">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Título"
          name="title"
          defaultValue={values.title}
          required
          onBlur={(e) => {
            const slug = e.currentTarget.form?.elements.namedItem("slug") as HTMLInputElement | null;
            if (slug && !slug.value) slug.value = slugify(e.currentTarget.value);
          }}
        />
        <Field label="Slug (URL)" name="slug" defaultValue={values.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
      </div>
      <Field label="Chamada curta" name="tagline" defaultValue={values.tagline} maxLength={200} />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Sinopse</span>
        <textarea
          name="synopsis"
          defaultValue={values.synopsis}
          rows={4}
          maxLength={2000}
          className="w-full rounded-lg border border-line bg-plum px-3.5 py-2.5 text-cream focus:border-rose focus:outline-none"
        />
      </label>

      <div className="grid gap-4 md:grid-cols-4">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Plano</span>
          <select name="tier" defaultValue={values.tier} className="w-full rounded-lg border border-line bg-plum px-3 py-2.5 text-cream">
            <option value="free">Grátis</option>
            <option value="premium">Premium</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Status</span>
          <select name="status" defaultValue={values.status} className="w-full rounded-lg border border-line bg-plum px-3 py-2.5 text-cream">
            <option value="draft">Rascunho</option>
            <option value="published">Publicada</option>
          </select>
        </label>
        <Field label="Capítulos na temporada" name="total_chapters" type="number" min={1} max={100} defaultValue={values.total_chapters} required />
        <Field label="Estreia (Brasília)" name="premiere_at" type="datetime-local" defaultValue={values.premiere_at} />
      </div>

      <label className="flex items-center gap-3 text-sm text-cream">
        <input type="checkbox" name="featured" defaultChecked={values.featured} className="size-4 accent-rose" />
        Destaque no topo do Descobrir
      </label>

      <Field label="Texto alternativo da capa" name="cover_alt" defaultValue={values.cover_alt} maxLength={200} hint="Descrição da capa para leitores de tela." />

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-cream">Tags</legend>
        {(Object.keys(kindLabels) as (keyof typeof kindLabels)[]).map((kind) => (
          <div key={kind} className="flex flex-wrap items-center gap-2">
            <span className="w-32 text-xs uppercase tracking-wider text-muted">{kindLabels[kind]}</span>
            {tags
              .filter((t) => t.kind === kind)
              .map((t) => (
                <label key={t.id} className="flex cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm has-[:checked]:border-rose has-[:checked]:bg-rose/15">
                  <input type="checkbox" name="tags" value={t.id} defaultChecked={values.tagIds.includes(t.id)} className="sr-only" />
                  {t.name}
                </label>
              ))}
          </div>
        ))}
      </fieldset>

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : values.id ? "Salvar alterações" : "Criar novelinha"}
      </button>
    </form>
  );
}
