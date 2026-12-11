"use client";

import Link from "next/link";
import { useActionState, useState } from "react";
import { saveStory } from "@/lib/actions/admin";
import { buttonStyles, Field, FormMessage, inputStyles } from "@/components/ui";
import type { TagRow } from "@/lib/data";
import { AUDIENCE_MIN_AGES, DEFAULT_ERA, ERA_HINT_PT, ERA_ORDER, type AudienceMinAge, type Era } from "@/lib/eras";

const kindLabels = { representation: "Representação", style: "Estilo", intensity: "Intensidade" } as const;

export type StoryFormValues = {
  id?: string;
  title: string;
  slug: string;
  tagline: string;
  synopsis: string;
  cover_alt: string;
  status: "draft" | "published";
  featured: boolean;
  /** datetime-local em Brasília; editado no painel de publicação. */
  publish_at: string;
  target_minutes: number | null;
  /** Época do cenário e público-alvo mínimo (null = todos os adultos); opcionais para quem não os conhece (padrão: hoje, todos). */
  era?: Era;
  audienceMinAge?: AudienceMinAge | null;
  tagIds: string[];
  categoryIds: string[];
  cast: { characterId: string; role: "protagonist" | "supporting" }[];
  /** Só no conto anônimo: assinatura (nome/cidade), ponto de vista e quem narra (informativos, exceto a assinatura). */
  anonymous?: { signatureName: string; signatureCity: string; pointOfView: "third" | "first"; narratorName: string | null };
};

export type CategoryOption = { id: string; name: string; published: boolean };

/** Série atual da história (só leitura aqui; edita-se na tela da série). */
export type StorySeriesInfo = { id: string; title: string; position: number };

export type CastOption = { id: string; name: string; kind: "individual" | "couple"; status: "draft" | "published" };

function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function StoryForm({
  values,
  tags,
  characters,
  categories,
  series,
}: {
  values: StoryFormValues;
  tags: TagRow[];
  characters: CastOption[];
  categories: CategoryOption[];
  series?: StorySeriesInfo | null;
}) {
  const [state, action, pending] = useActionState(saveStory, null);
  const [cast, setCast] = useState<Record<string, "protagonist" | "supporting">>(
    () => Object.fromEntries(values.cast.map((c) => [c.characterId, c.role])),
  );
  const toggleCast = (id: string, on: boolean) =>
    setCast((prev) => {
      const next = { ...prev };
      if (on) next[id] = "protagonist";
      else delete next[id];
      return next;
    });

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
      {values.anonymous && (
        <fieldset className="space-y-3 rounded-xl border border-line/60 bg-plum/40 p-4">
          <legend className="px-1 text-sm font-medium text-cream">Conto anônimo enviado</legend>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Assinatura (nome)" name="signature_name" defaultValue={values.anonymous.signatureName} maxLength={60} />
            <Field label="Cidade" name="signature_city" defaultValue={values.anonymous.signatureCity} maxLength={60} />
          </div>
          <p className="text-xs text-muted">
            Ponto de vista: {values.anonymous.pointOfView === "first" ? "primeira pessoa" : "terceira pessoa"}
            {values.anonymous.narratorName ? ` · Narra: ${values.anonymous.narratorName}` : ""}
          </p>
        </fieldset>
      )}
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Sinopse</span>
        <textarea
          name="synopsis"
          defaultValue={values.synopsis}
          rows={4}
          maxLength={2000}
          className={inputStyles}
        />
      </label>

      {/* Status e lançamento são editados no painel "Publicação" (scheduleStory); aqui só seguem como estão. */}
      <input type="hidden" name="status" value={values.status} />
      <input type="hidden" name="publish_at" value={values.publish_at} />
      <div className="max-w-xs">
        <Field
          label="Duração alvo (min)"
          name="target_minutes"
          type="number"
          min={1}
          max={180}
          defaultValue={values.target_minutes ?? ""}
          hint="Mostrada às leitoras enquanto não há narração."
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Época</span>
          <select name="era" defaultValue={values.era ?? DEFAULT_ERA} className={inputStyles}>
            {ERA_ORDER.map((e) => (
              <option key={e} value={e}>
                {ERA_HINT_PT[e]}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Público-alvo</span>
          <select name="audience_min_age" defaultValue={values.audienceMinAge ? String(values.audienceMinAge) : ""} className={inputStyles}>
            <option value="">Todos os adultos</option>
            {AUDIENCE_MIN_AGES.map((a) => (
              <option key={a} value={a}>
                Voltada para quem tem {a}+
              </option>
            ))}
          </select>
        </label>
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

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-cream">Categorias (temas)</legend>
        {/* Sempre enviado: sem nenhuma marcada, limpa as categorias da história. */}
        <input type="hidden" name="categories_edited" value="1" />
        {categories.length === 0 ? (
          <p className="text-sm text-muted">
            Nenhuma categoria cadastrada ainda.{" "}
            <Link href="/admin/categorias/nova" className="text-rose hover:underline">
              Criar categoria
            </Link>
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {categories.map((c) => (
              <label
                key={c.id}
                className="flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full border border-line px-3 py-1 text-sm has-[:checked]:border-rose has-[:checked]:bg-rose/15 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-rose"
              >
                <input type="checkbox" name="categories" value={c.id} defaultChecked={values.categoryIds.includes(c.id)} className="sr-only" />
                {c.name}
                {!c.published && <span className="text-xs text-amber">rascunho</span>}
              </label>
            ))}
          </div>
        )}
        <p className="text-xs text-muted">Uma história pode ter vários temas. Categoria em rascunho só aparece para as leitoras depois de publicada.</p>
      </fieldset>

      <div className="space-y-1">
        <p className="text-sm font-medium text-cream">Série</p>
        {series ? (
          <p className="text-sm text-cream/90">
            Parte {series.position} da série{" "}
            <Link href={`/admin/series/${series.id}`} className="font-semibold text-rose underline-offset-2 hover:underline">
              {series.title}
            </Link>
            . A ordem e a lista de partes são editadas na tela da série.
          </p>
        ) : (
          <p className="text-sm text-muted">
            Não faz parte de nenhuma série. Para incluir, abra uma série em{" "}
            <Link href="/admin/series" className="text-rose hover:underline">
              Séries
            </Link>{" "}
            e adicione esta história.
          </p>
        )}
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-medium text-cream">Elenco</legend>
        <input type="hidden" name="cast_edited" value="1" />
        {Object.entries(cast).map(([id, role]) => (
          <input key={id} type="hidden" name="cast" value={`${id}:${role}`} />
        ))}
        {characters.length === 0 ? (
          <p className="text-sm text-muted">Nenhuma personagem cadastrada ainda. Crie em Personagens.</p>
        ) : (
          <ul className="grid gap-2 md:grid-cols-2">
            {characters.map((c) => {
              const checked = c.id in cast;
              return (
                <li key={c.id} className="flex items-center gap-3 rounded-lg border border-line/60 bg-plum/60 px-3 py-2 text-sm">
                  <label className="flex min-h-9 flex-1 cursor-pointer items-center gap-2 text-cream">
                    <input type="checkbox" checked={checked} onChange={(e) => toggleCast(c.id, e.target.checked)} className="size-4 accent-rose" />
                    <span>
                      {c.name}
                      {c.kind === "couple" && <span className="text-muted"> · casal</span>}
                      {c.status === "draft" && <span className="text-amber"> · rascunho</span>}
                    </span>
                  </label>
                  {checked && (
                    <select
                      aria-label={`Papel de ${c.name}`}
                      value={cast[c.id]}
                      onChange={(e) => setCast((prev) => ({ ...prev, [c.id]: e.target.value as "protagonist" | "supporting" }))}
                      className="rounded-md border border-line bg-night px-2 py-1 text-xs text-cream"
                    >
                      <option value="protagonist">Protagonista</option>
                      <option value="supporting">Apoio</option>
                    </select>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="text-xs text-muted">Personagens em rascunho só aparecem para as leitoras depois de publicadas.</p>
      </fieldset>

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : values.id ? "Salvar alterações" : "Criar história"}
      </button>
    </form>
  );
}
