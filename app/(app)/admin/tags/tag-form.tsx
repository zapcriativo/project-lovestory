"use client";

import { useActionState } from "react";
import { createTag } from "@/lib/actions/admin";
import { buttonStyles, Field, FormMessage } from "@/components/ui";

export function TagForm() {
  const [state, action, pending] = useActionState(createTag, null);
  return (
    <form action={action} className="grid items-end gap-3 rounded-xl border border-line/60 bg-plum p-4 md:grid-cols-[1fr_1fr_160px_90px_auto]">
      <Field label="Nome" name="name" required maxLength={40} />
      <Field label="Slug" name="slug" required pattern="[a-z0-9]+(-[a-z0-9]+)*" />
      <label className="block space-y-1.5">
        <span className="text-sm font-medium text-cream">Tipo</span>
        <select name="kind" className="w-full rounded-lg border border-line bg-night px-3 py-2.5 text-cream">
          <option value="representation">Representação</option>
          <option value="style">Estilo</option>
          <option value="intensity">Intensidade</option>
        </select>
      </label>
      <Field label="Ordem" name="sort_order" type="number" defaultValue={50} />
      <button type="submit" disabled={pending} className={buttonStyles.primary}>
        Criar
      </button>
      <div className="md:col-span-5">
        <FormMessage error={state?.error} success={state?.success} />
      </div>
    </form>
  );
}
