"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { clearEmailBucket, enforceAuthRateLimit, RateLimitedError } from "@/lib/auth-rate-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { signInErrorMessage, signUpErrorMessage } from "@/lib/auth-errors";
import { AGE_GATE_COOKIE } from "@/lib/constants";
import { isAdult } from "@/lib/age";
import { signupsOpen } from "@/lib/signups";
import { asErrorCode, type ErrorCode, type SuccessCode } from "@/lib/error-codes";

/** `values`: campos NÃO sensíveis devolvidos para repreencher o formulário após erro (nunca a senha). */
export type FormState = { error?: string; success?: string; values?: Record<string, string> } | null;

/**
 * Estado das actions de conta (cadastro, login, nome): `error`/`success` são CÓDIGOS (lib/error-codes.ts), não texto; a tela
 * traduz pelo catálogo de mensagens. Continua compatível com FormState.
 */
export type AccountFormState = { error?: ErrorCode; success?: SuccessCode; values?: Record<string, string> } | null;

const text = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v.slice(0, 200) : "";
};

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
  display_name: z.string().trim().min(2, "display_name_required").max(40),
  email: z.email("invalid_email"),
  password: z.string().min(8, "password_too_short"),
  birth_date: z.iso.date("birth_date_required"),
  terms: z.literal("on", { error: "terms_required" }),
});

export async function signUp(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const values = {
    display_name: text(formData, "display_name"),
    email: text(formData, "email"),
    birth_date: text(formData, "birth_date"),
    terms: text(formData, "terms") === "on" ? "on" : "",
  };
  if (!signupsOpen()) return { error: "signups_closed", values };
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: asErrorCode(parsed.error.issues[0]?.message), values };
  const { display_name, email, password, birth_date } = parsed.data;

  if (!isAdult(birth_date)) {
    return { error: "underage", values };
  }

  const requestHeaders = await headers();
  try {
    await enforceAuthRateLimit("signup", email, clientIpFromHeaders(requestHeaders));
    await auth.api.signUpEmail({
      body: { email, password, name: display_name, raw_user_meta_data: { birth_date, terms_accepted: true } },
      headers: requestHeaders,
    });
  } catch (e) {
    if (e instanceof RateLimitedError) return { error: "too_many_attempts", values };
    return { error: signUpErrorMessage(e), values };
  }
  redirect(safeNext(formData.get("next")));
}

const signInSchema = z.object({
  email: z.email("invalid_email"),
  password: z.string().min(1, "password_required"),
});

export async function signIn(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const values = { email: text(formData, "email") };
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: asErrorCode(parsed.error.issues[0]?.message), values };

  const requestHeaders = await headers();
  const ip = clientIpFromHeaders(requestHeaders);
  try {
    await enforceAuthRateLimit("signin", parsed.data.email, ip);
    await auth.api.signInEmail({ body: parsed.data, headers: requestHeaders });
  } catch (e) {
    if (e instanceof RateLimitedError) return { error: "too_many_attempts", values };
    return { error: signInErrorMessage(e), values };
  }
  await clearEmailBucket("signin", parsed.data.email, ip);

  redirect(safeNext(formData.get("next")));
}

export async function signOut() {
  await auth.api.signOut({ headers: await headers() }).catch(() => undefined);
  redirect("/entrar");
}
