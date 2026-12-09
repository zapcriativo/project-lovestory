"use client";

import { useActionState } from "react";
import type { FormState } from "@/lib/actions/auth";
import { buttonStyles, cx, FormMessage } from "@/components/ui";

/**
 * Painel de capa do admin (categoria ou série): envia um arquivo (PNG/JPG/WEBP até 10 MB) e, havendo capa, remove.
 * As server actions vêm da página: `uploadAction` (useActionState) e `removeAction` (formData). `idField` é o nome do
 * campo com o id esperado pela action (`category_id` ou `series_id`).
 */
export function AdminCoverPanel({
  idField,
  id,
  hasCover,
  uploadAction,
  removeAction,
}: {
  idField: "category_id" | "series_id";
  id: string;
  hasCover: boolean;
  uploadAction: (prev: FormState, formData: FormData) => Promise<FormState>;
  removeAction: (formData: FormData) => Promise<void>;
}) {
  const [state, action, pending] = useActionState(uploadAction, null);
  const inputId = `${idField}-cover-file`;
  return (
    <div className="space-y-4 rounded-xl border border-line/60 bg-plum p-4">
      <form action={action} className="space-y-2">
        <input type="hidden" name={idField} value={id} />
        <label htmlFor={inputId} className="block text-sm font-medium text-cream">
          {hasCover ? "Trocar capa" : "Enviar capa"}
        </label>
        <input
          id={inputId}
          type="file"
          name="file"
          required
          accept="image/png,image/jpeg,image/webp"
          className="block w-full text-sm text-muted file:mr-3 file:rounded-md file:border-0 file:bg-wine-soft file:px-3 file:py-1.5 file:text-cream"
        />
        <p className="text-xs text-muted">PNG, JPG ou WEBP, até 10 MB. Formato vertical (3:4) funciona melhor.</p>
        <button type="submit" disabled={pending} className={cx(buttonStyles.outline, "w-full py-2 text-sm")}>
          {pending ? "Enviando…" : "Enviar"}
        </button>
        <FormMessage error={state?.error} success={state?.success} />
      </form>
      {hasCover && (
        <form action={removeAction} className="border-t border-line/60 pt-3">
          <input type="hidden" name={idField} value={id} />
          <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
            Remover capa
          </button>
        </form>
      )}
    </div>
  );
}
