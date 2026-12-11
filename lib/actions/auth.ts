"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/lib/auth";
import { clearEmailBucket, enforceAuthRateLimit, RateLimitedError } from "@/lib/auth-rate-limit";
import { clientIpFromHeaders } from "@/lib/client-ip";
import { signInErrorMessage, signUpErrorMessage } from "@/lib/auth-errors";
import { rememberAgeGate } from "@/lib/age-gate";
import { isAdult } from "@/lib/age";
import { signupsOpen } from "@/lib/signups";
import { asErrorCode, type ErrorCode, type SuccessCode } from "@/lib/error-codes";

/** `values`: campos NÃO sensíveis devolvidos para repreencher o formulário após erro (nunca a senha). */
export type FormState = { error?: string; success?: string; values?: Record<string, string> } | null;

/**
 * Estado das actions de conta (cadastro, login, nome): `error`/`success` são CÓDIGOS (lib/error-codes.ts), não texto; a tela
 * traduz pelo catálogo de mensagens. Continua compatível com FormState.
 */
export type AccountFormState = {
  error?: ErrorCode;
  success?: SuccessCode;
  values?: Record<string, string>;
  /** Só no modo pop-up (`inline=1`), quando deu certo: a conta entrou ("signed_in") ou foi criada e já entrou ("signed_up"). Sem texto: o front só fecha o pop-up e dá `router.refresh()`. */
  done?: "signed_in" | "signed_up";
  /** Junto com `done`: para onde a pessoa ia (caminho interno seguro, padrão "/"). O front pode dar `router.push(next)`. */
  next?: string;
} | null;

const text = (formData: FormData, name: string) => {
  const v = formData.get(name);
  return typeof v === "string" ? v.slice(0, 200) : "";
};

function safeNext(value: FormDataEntryValue | null, fallback = "/") {
  const next = typeof value === "string" ? value : "";
  // Só caminhos internos, para não virar redirecionamento aberto (`//host`, `/\host` e caracteres de controle ficam de fora).
  return next.startsWith("/") && !next.startsWith("//") && !/[\\\u0000-\u001f]/.test(next) ? next : fallback;
}

/** Pop-up: `inline=1` no formulário = não redireciona; devolve o sucesso e o `next` seguro (o front faz router.refresh()). */
const isInline = (formData: FormData) => formData.get("inline") === "1";

/** Fallback sem JavaScript (página /maiores): grava o cookie de 18+ e vai para `next` (padrão: home). */
export async function confirmAge(formData: FormData) {
  await rememberAgeGate();
  redirect(safeNext(formData.get("next"), "/"));
}

/** Modal de 18+: grava o cookie e devolve `{ ok: true }` sem navegar. */
export async function acknowledgeAge(): Promise<{ ok: true }> {
  await rememberAgeGate();
  return { ok: true };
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
  if (isInline(formData)) return { done: "signed_up", next: safeNext(formData.get("next")) };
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

  if (isInline(formData)) return { done: "signed_in", next: safeNext(formData.get("next")) };
  redirect(safeNext(formData.get("next")));
}

export async function signOut() {
  await auth.api.signOut({ headers: await headers() }).catch(() => undefined);
  redirect("/");
}

/** O cadastro está aberto? (SIGNUPS_OPEN=true). O pop-up mostra "Cadastros em breve" na aba de criar conta quando false. */
export async function getSignupsOpen(): Promise<boolean> {
  return signupsOpen();
}
