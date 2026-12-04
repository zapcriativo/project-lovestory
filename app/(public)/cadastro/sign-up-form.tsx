"use client";

import Link from "next/link";
import { useActionState } from "react";
import { signUp } from "@/lib/actions/auth";
import { buttonStyles, Field, FormMessage } from "@/components/ui";

export function SignUpForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signUp, null);
  const v = state?.values;
  const maxBirth = new Date();
  maxBirth.setFullYear(maxBirth.getFullYear() - 18);

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <Field label="Como quer ser chamada(o)" name="display_name" defaultValue={v?.display_name} autoComplete="nickname" required maxLength={40} />
      <Field label="E-mail" name="email" defaultValue={v?.email} type="email" autoComplete="email" required />
      <Field label="Senha" name="password" type="password" autoComplete="new-password" minLength={8} required hint="Mínimo de 8 caracteres." />
      <Field
        label="Data de nascimento"
        name="birth_date"
        type="date"
        defaultValue={v?.birth_date}
        required
        max={maxBirth.toISOString().slice(0, 10)}
        hint="Usada só para confirmar que você tem 18 anos ou mais."
      />
      <label className="flex items-start gap-3 text-sm text-muted">
        <input type="checkbox" name="terms" defaultChecked={v?.terms === "on"} required className="mt-1 size-4 accent-rose" />
        <span>
          Tenho 18 anos ou mais e aceito os{" "}
          <Link href="/termos" target="_blank" className="text-rose underline-offset-2 hover:underline">
            termos e a política de privacidade
          </Link>
          .
        </span>
      </label>
      <FormMessage error={state?.error} success={state?.success} />
      <button type="submit" disabled={pending} className={`${buttonStyles.primary} w-full`}>
        {pending ? "Criando conta…" : "Criar conta"}
      </button>
    </form>
  );
}
