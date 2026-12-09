"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signUp } from "@/lib/actions/auth";
import { buttonStyles, Field, FormMessage } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { errorText, successText } from "@/lib/i18n/account-messages";

export function SignUpForm({ next }: { next: string }) {
  const t = useT();
  const [state, action, pending] = useActionState(signUp, null);
  const v = state?.values;
  const maxBirth = new Date();
  maxBirth.setFullYear(maxBirth.getFullYear() - 18);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label={t("auth.displayName")} name="display_name" defaultValue={v?.display_name} autoComplete="nickname" required maxLength={40} />
      <Field label={t("auth.email")} name="email" defaultValue={v?.email} type="email" autoComplete="email" required />
      <Field label={t("auth.password")} name="password" type="password" autoComplete="new-password" minLength={8} required hint={t("auth.passwordHint")} />
      <Field
        label={t("auth.birthDate")}
        name="birth_date"
        type="date"
        defaultValue={v?.birth_date}
        required
        max={maxBirth.toISOString().slice(0, 10)}
        hint={t("auth.birthHint")}
      />
      <label className="flex items-start gap-3 text-sm text-muted">
        <input type="checkbox" name="terms" defaultChecked={v?.terms === "on"} required className="mt-1 size-4 accent-rose" />
        <span>
          {t("auth.termsBefore")}
          <Link href="/termos" target="_blank" className="text-rose underline-offset-2 hover:underline">
            {t("auth.termsLink")}
          </Link>
          {t("auth.termsAfter")}
        </span>
      </label>
      <FormMessage error={errorText(t, state?.error)} success={successText(t, state?.success)} />
      <button type="submit" disabled={pending} className={`${buttonStyles.primary} w-full`}>
        {pending ? t("auth.signUpSubmitting") : t("auth.signUpSubmit")}
      </button>
    </form>
  );
}
