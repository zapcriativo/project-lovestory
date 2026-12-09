"use client";

import { useActionState } from "react";
import { saveCategory } from "@/lib/actions/admin-categories";
import { slugify } from "@/components/slugify";
import { buttonStyles, Field, FormMessage, inputStyles } from "@/components/ui";

export type CategoryFormValues = {
  id?: string;
  name: string;
  slug: string;
  description: string;
  cover_alt: string;
  brief_theme: string;
  brief_context: string;
  published: boolean;
  sort_order: number;
};

export function CategoryForm({ values }: { values: CategoryFormValues }) {
  const [state, action, pending] = useActionState(saveCategory, null);
  return (
    <form action={action} className="space-y-5">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Nome"
          name="name"
          defaultValue={values.name}
          required
          maxLength={60}
          onBlur={(e) => {
            const slug = e.currentTarget.form?.elements.namedItem("slug") as HTMLInputElement | null;
            if (slug && !slug.value) slug.value = slugify(e.currentTarget.value);
          }}
        />
        <Field label="Slug (URL)" name="slug" defaultValue={values.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="Endereço: /categoria/slug" />
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Descrição (aparece na página do tema)</span>
        <textarea name="description" defaultValue={values.description} rows={4} maxLength={2000} className={inputStyles} />
      </label>

      <Field
        label="Texto alternativo da capa"
        name="cover_alt"
        defaultValue={values.cover_alt}
        maxLength={200}
        hint="Descrição da capa para leitores de tela. A capa é enviada no painel ao lado, depois de criar a categoria."
      />

      <fieldset className="space-y-4 rounded-xl border border-line/60 bg-plum/60 p-4">
        <legend className="px-1 text-sm font-medium text-cream">Briefing para o &ldquo;Gerar com IA&rdquo;</legend>
        <p className="text-xs text-muted">
          Ao escolher esta categoria em Gerar com IA, o botão &ldquo;Usar briefing da categoria&rdquo; preenche Tema e Contexto com estes textos (editáveis).
        </p>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Tema base (até 500 caracteres)</span>
          <textarea name="brief_theme" defaultValue={values.brief_theme} rows={2} maxLength={500} className={inputStyles} />
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Contexto base (até 4000 caracteres)</span>
          <textarea name="brief_context" defaultValue={values.brief_context} rows={6} maxLength={4000} className={inputStyles} />
        </label>
      </fieldset>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ordem no Descobrir" name="sort_order" type="number" defaultValue={values.sort_order} hint="Menor aparece primeiro. Dá para reordenar na lista." />
        <label className="flex items-center gap-3 self-center text-sm text-cream">
          <input type="checkbox" name="published" defaultChecked={values.published} className="size-4 accent-rose" />
          Publicada (aparece para as leitoras quando tiver história lançada)
        </label>
      </div>

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : values.id ? "Salvar alterações" : "Criar categoria"}
      </button>
    </form>
  );
}
