"use client";

import { useActionState, useEffect, useRef } from "react";
import { signIn, type AccountFormState } from "@/lib/actions/auth";
import { buttonStyles, Field, FormMessage } from "@/components/ui";
import { useT } from "@/lib/i18n/client";
import { errorText } from "@/lib/i18n/account-messages";

/**
 * Formulário de login. Na página /entrar (sem JS) a action redireciona. No pop-up (`inline`) ela devolve `done` e
 * quem chamou (`onDone`) fecha o pop-up e atualiza a página.
 */
export function SignInForm({
  next,
  inline = false,
  onDone,
  autoFocus = false,
}: {
  next: string;
  inline?: boolean;
  onDone?: (state: NonNullable<AccountFormState>) => void;
  autoFocus?: boolean;
}) {
  const t = useT();
  const [state, action, pending] = useActionState(signIn, null);
  const handled = useRef<unknown>(null);
  useEffect(() => {
    if (state?.done && handled.current !== state) {
      handled.current = state;
      onDone?.(state);
    }
  }, [state, onDone]);
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      {inline && <input type="hidden" name="inline" value="1" />}
      <Field
        label={t("auth.email")}
        name="email"
        defaultValue={state?.values?.email}
        type="email"
        autoComplete="email"
        required
        autoFocus={autoFocus}
        data-autofocus={autoFocus ? "" : undefined}
      />
      <Field label={t("auth.password")} name="password" type="password" autoComplete="current-password" required />
      <FormMessage error={errorText(t, state?.error)} />
      <button type="submit" disabled={pending} className={`${buttonStyles.primary} w-full`}>
        {pending ? t("auth.signInSubmitting") : t("auth.signInSubmit")}
      </button>
    </form>
  );
}
