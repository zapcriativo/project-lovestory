"use client";

import { useActionState, useState } from "react";
import { saveCharacter } from "@/lib/actions/admin-characters";
import { countryOptions } from "@/lib/format";
import { buttonStyles, Field, FormMessage } from "@/components/ui";

export type CharacterFormValues = {
  id?: string;
  name: string;
  slug: string;
  kind: "individual" | "couple";
  origin_country: string;
  age: string;
  bio: string;
  personality: string;
  visual: string;
  status: "draft" | "published";
  sort_order: number;
  avatar_alt: string;
  memberIds: string[];
};

const inputClass = "w-full rounded-lg border border-line bg-plum px-3 py-2.5 text-cream focus:border-rose focus:outline-none focus:ring-2 focus:ring-rose/30";

function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

export function CharacterForm({ values, individuals }: { values: CharacterFormValues; individuals: { id: string; name: string }[] }) {
  const [state, action, pending] = useActionState(saveCharacter, null);
  const [kind, setKind] = useState(values.kind);
  const isCouple = kind === "couple";
  const options = individuals.filter((c) => c.id !== values.id);
  const countries = countryOptions();

  return (
    <form action={action} className="space-y-5">
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Field
          label="Nome"
          name="name"
          defaultValue={values.name}
          required
          maxLength={80}
          onBlur={(e) => {
            const slug = e.currentTarget.form?.elements.namedItem("slug") as HTMLInputElement | null;
            if (slug && !slug.value) slug.value = slugify(e.currentTarget.value);
          }}
        />
        <Field label="Slug (URL)" name="slug" defaultValue={values.slug} required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Tipo</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value as "individual" | "couple")} className={inputClass}>
            <option value="individual">Individual</option>
            <option value="couple">Casal</option>
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-sm font-medium text-cream">Status</span>
          <select name="status" defaultValue={values.status} className={inputClass}>
            <option value="draft">Rascunho</option>
            <option value="published">Publicada</option>
          </select>
        </label>
        <Field label="Ordem no Descobrir" name="sort_order" type="number" defaultValue={values.sort_order} hint="Menor aparece primeiro." />
      </div>

      {isCouple ? (
        <fieldset className="space-y-3 rounded-xl border border-line/60 bg-plum/60 p-4">
          <legend className="px-1 text-sm font-medium text-cream">Quem forma o casal</legend>
          {[0, 1].map((i) => (
            <label key={i} className="block space-y-1.5">
              <span className="text-sm text-muted">Pessoa {i + 1}</span>
              <select name="member_ids" defaultValue={values.memberIds[i] ?? ""} required className={inputClass}>
                <option value="">Escolher…</option>
                {options.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          ))}
          <p className="text-xs text-muted">O casal herda a origem das duas pessoas; não tem origem nem idade próprias.</p>
        </fieldset>
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <label className="block space-y-1.5">
            <span className="text-sm font-medium text-cream">Origem (país)</span>
            <select name="origin_country" defaultValue={values.origin_country} className={inputClass}>
              <option value="">Não informar</option>
              {countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.label}
                </option>
              ))}
            </select>
          </label>
          <Field label="Idade (18+)" name="age" type="number" min={18} max={120} defaultValue={values.age} required />
        </div>
      )}

      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Bio (aparece na página da personagem)</span>
        <textarea name="bio" defaultValue={values.bio} rows={4} maxLength={2000} className={inputClass} />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Personalidade (usada pela IA)</span>
        <textarea name="personality" defaultValue={values.personality} rows={3} maxLength={2000} className={inputClass} />
      </label>
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Aparência / visual (em inglês, usada nas imagens)</span>
        <textarea name="visual" defaultValue={values.visual} rows={3} maxLength={1000} className={inputClass} />
        <span className="block text-xs text-muted">Só adultos (18+). Necessária para gerar a foto de perfil com a Venice.</span>
      </label>
      <Field label="Texto alternativo da foto" name="avatar_alt" defaultValue={values.avatar_alt} maxLength={200} hint="Descrição da foto para leitores de tela." />

      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        {pending ? "Salvando…" : values.id ? "Salvar alterações" : "Criar personagem"}
      </button>
    </form>
  );
}
