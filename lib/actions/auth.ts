"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { AGE_GATE_COOKIE } from "@/lib/constants";
import { isAdult } from "@/lib/age";

export type FormState = { error?: string; success?: string } | null;

function safeNext(value: FormDataEntryValue | null, fallback = "/descobrir") {
  const next = typeof value === "string" ? value : "";
  // Só caminhos internos, para não virar redirecionamento aberto.
  return next.startsWith("/") && !next.startsWith("//") ? next : fallback;
}

export async function confirmAge(formData: FormData) {
  const store = await cookies();
  store.set(AGE_GATE_COOKIE, "1", { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 60 * 60 * 24 * 30, path: "/" });
  redirect(safeNext(formData.get("next"), "/"));
}

const signUpSchema = z.object({
  display_name: z.string().trim().min(2, "Conte como quer ser chamada(o).").max(40),
  email: z.email("E-mail inválido."),
  password: z.string().min(8, "A senha precisa de pelo menos 8 caracteres."),
  birth_date: z.iso.date("Informe sua data de nascimento."),
  terms: z.literal("on", { error: "É preciso aceitar os termos e confirmar a maioridade." }),
});

export async function signUp(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os dados." };
  const { display_name, email, password, birth_date } = parsed.data;

  if (!isAdult(birth_date)) {
    return { error: "O Entrelinhas é exclusivo para maiores de 18 anos." };
  }

  const supabase = await createClient();
  const origin = (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL;
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { display_name, birth_date, terms_accepted: true },
      emailRedirectTo: `${origin}/auth/confirm?next=/descobrir`,
    },
  });

  if (error) {
    if (error.code === "user_already_exists") return { error: "Já existe uma conta com este e-mail." };
    if (error.code === "weak_password") return { error: "Escolha uma senha mais forte." };
    return { error: "Não foi possível criar a conta agora. Tente de novo." };
  }

  if (!data.session) {
    return { success: "Enviamos um link de confirmação para o seu e-mail." };
  }
  redirect(safeNext(formData.get("next")));
}

const signInSchema = z.object({
  email: z.email("E-mail inválido."),
  password: z.string().min(1, "Informe a senha."),
});

export async function signIn(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os dados." };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) return { error: "E-mail ou senha incorretos." };

  redirect(safeNext(formData.get("next")));
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/entrar");
}
