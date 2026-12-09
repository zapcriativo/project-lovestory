"use client";

import { useActionState } from "react";
import { updateDisplayName } from "@/lib/actions/account";
import { buttonStyles, Field, FormMessage } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { errorText, successText } from "@/lib/i18n/account-messages";

export function DisplayNameForm({ initial }: { initial: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(updateDisplayName, null);
  return (
    <form action={action} className="space-y-3">
      <Field label={t("account.displayName")} name="display_name" defaultValue={initial} maxLength={40} required />
      <FormMessage error={errorText(t, state?.error)} success={successText(t, state?.success)} />
      <button type="submit" disabled={pending} className={buttonStyles.outline}>
        {t("account.save")}
      </button>
    </form>
  );
}
