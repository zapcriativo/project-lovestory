"use client";

import { useActionState } from "react";
import { signIn } from "@/lib/actions/auth";
import { buttonStyles, Field, FormMessage } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/account-messages";

export function SignInForm({ next }: { next: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(signIn, null);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label={t("auth.email")} name="email" defaultValue={state?.values?.email} type="email" autoComplete="email" required />
      <Field label={t("auth.password")} name="password" type="password" autoComplete="current-password" required />
      <FormMessage error={errorText(t, state?.error)} />
      <button type="submit" disabled={pending} className={`${buttonStyles.primary} w-full`}>
        {pending ? t("auth.signInSubmitting") : t("auth.signInSubmit")}
      </button>
    </form>
  );
}
