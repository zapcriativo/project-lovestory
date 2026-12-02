"use client";

import { useActionState } from "react";
import { updateDisplayName } from "@/lib/actions/account";
import { buttonStyles, Field, FormMessage } from "@/components/ui";

export function DisplayNameForm({ initial }: { initial: string }) {
  const [state, action, pending] = useActionState(updateDisplayName, null);
  return (
    <form action={action} className="space-y-3">
      <Field label="Nome de exibição" name="display_name" defaultValue={initial} maxLength={40} required />
      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={buttonStyles.outline}>
        Salvar
      </button>
    </form>
  );
}
