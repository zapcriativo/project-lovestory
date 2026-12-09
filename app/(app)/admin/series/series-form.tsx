"use client";

import { useActionState } from "react";
import { saveSeries } from "@/lib/actions/admin-series";
import { slugify } from "@/components/slugify";
import { buttonStyles, Field, FormMessage, inputStyles } from "@/components/ui";

export type SeriesFormValues = {
  id?: string;
  title: string;
  slug: string;
  synopsis: string;
  cover_alt: string;
  character_id: string;
  published: boolean;
  sort_order: number;
};

export type OwnerOption = { id: string; name: string; kind: "individual" | "couple"; status: "draft" | "published" };

export function SeriesForm({ values, owners }: { values: SeriesFormValues; owners: OwnerOption[] }) {
  const [state, action, pending] = useActionState(saveSeries, null);
  const couples = owners.filter((o) => o.kind === "couple");
  const individuals = owners.filter((o) => o.kind === "individual");
  const option = (o: OwnerOption) => (
    <option key={o.id} value={o.id}>
      {o.name}
      {o.status === "draft" ? " (rascunho)" : ""}
    </option>
  );

  return (
    <form action={action} className="space-y-5">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Título"
          name="title"
          defaultValue={values.title}
          required
          maxLength={120}
          onBlur={(e) => {
            const slug = e.currentTarget.form?.elements.namedItem("slug") as HTMLInputElement | null;
            if (slug && !slug.value) slug.value = slugify(e.currentTarget.value);
          }}
        />
        <Field label="Slug (URL)" name="slug" defaultValue={values.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" hint="Endereço: /serie/slug" />
      </div>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Sinopse (aparece na página da série)</span>
        <textarea name="synopsis" defaultValue={values.synopsis} rows={4} maxLength={2000} className={inputStyles} />
      </label>

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Dono da série (casal ou personagem)</span>
        <select name="character_id" defaultValue={values.character_id} className={inputStyles}>
          <option value="">Sem dono</option>
          {couples.length > 0 && <optgroup label="Casais">{couples.map(option)}</optgroup>}
          {individuals.length > 0 && <optgroup label="Personagens">{individuals.map(option)}</optgroup>}
        </select>
        <span className="block text-xs text-muted">
          A série aparece na página do dono. Série de casal também aparece na página de cada pessoa do casal.
        </span>
      </label>

      <Field
        label="Texto alternativo da capa"
        name="cover_alt"
        defaultValue={values.cover_alt}
        maxLength={200}
        hint="Descrição da capa para leitores de tela. A capa é enviada no painel ao lado, depois de criar a série."
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Ordem" name="sort_order" type="number" defaultValue={values.sort_order} hint="Menor aparece primeiro (na página da personagem)." />
        <label className="flex items-center gap-3 self-center text-sm text-cream">
          <input type="checkbox" name="published" defaultChecked={values.published} className="size-4 accent-rose" />
          Publicada (aparece para as leitoras quando tiver parte lançada)
        </label>
      </div>

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : values.id ? "Salvar alterações" : "Criar série"}
      </button>
    </form>
  );
}
