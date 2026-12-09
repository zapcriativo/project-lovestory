// Regras puras do cadastro/login (sem dependências de servidor): validação 18+/termos e mapeamento de erros.
import { isAdult } from "@/lib/age";
import type { ErrorCode } from "@/lib/error-codes";

export type SignUpMeta = { display_name: string; birth_date: string; terms_accepted: boolean };

export class SignUpRefusal extends Error {
  constructor(
    readonly code: "underage" | "terms" | "invalid",
    message: string,
  ) {
    super(message);
  }
}

/**
 * Monta o `raw_user_meta_data` que o gatilho handle_new_user lê. Só entram as três chaves conhecidas, validadas:
 * qualquer outra coisa enviada (ex.: role) é descartada. O papel admin nunca vem daqui.
 */
export function buildSignUpMeta(input: { name?: unknown; meta?: unknown }, today: Date = new Date()): SignUpMeta {
  const meta = input.meta && typeof input.meta === "object" ? (input.meta as Record<string, unknown>) : {};
  const birth = typeof meta.birth_date === "string" ? meta.birth_date : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth) || !isAdult(birth, today)) {
    throw new SignUpRefusal("underage", "O Entrelinhas é exclusivo para maiores de 18 anos.");
  }
  if (meta.terms_accepted !== true) {
    throw new SignUpRefusal("terms", "É preciso aceitar os termos e confirmar a maioridade.");
  }
  const name = typeof input.name === "string" ? input.name.trim() : "";
  if (name.length < 2 || name.length > 40) {
    throw new SignUpRefusal("invalid", "Conte como quer ser chamada(o).");
  }
  return { display_name: name, birth_date: birth, terms_accepted: true };
}

type AuthErrorLike = { status?: unknown; body?: { code?: unknown } | null; code?: unknown; message?: unknown };

function codeOf(e: unknown): string {
  const err = (e ?? {}) as AuthErrorLike;
  return String(err.body?.code ?? err.code ?? "");
}

const REFUSAL_CODE: Record<SignUpRefusal["code"], ErrorCode> = { underage: "underage", terms: "terms_required", invalid: "display_name_required" };

/** Código de erro (lib/error-codes.ts) de um erro de cadastro vindo do Better Auth ou do banco (P0001 do gatilho). */
export function signUpErrorMessage(e: unknown): ErrorCode {
  if (e instanceof SignUpRefusal) return REFUSAL_CODE[e.code];
  const err = (e ?? {}) as AuthErrorLike;
  const code = codeOf(e);
  if (code === "SIGNUPS_CLOSED") return "signups_closed";
  if (code === "SIGNUP_UNDERAGE") return "underage";
  if (code === "SIGNUP_TERMS") return "terms_required";
  if (code === "SIGNUP_INVALID") return "display_name_required";
  if (code.startsWith("USER_ALREADY_EXISTS")) return "email_taken";
  if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") return "password_weak";
  if (err.status === 429 || err.status === "TOO_MANY_REQUESTS") return "too_many_attempts";
  // Mensagem do gatilho (P0001) que pode chegar por defesa em profundidade.
  const text = String(err.message ?? "");
  if (text.includes("underage_or_missing_birth_date")) return "underage";
  if (text.includes("terms_not_accepted")) return "terms_required";
  return "signup_failed";
}

export function signInErrorMessage(e: unknown): ErrorCode {
  const err = (e ?? {}) as AuthErrorLike;
  if (err.status === 429 || err.status === "TOO_MANY_REQUESTS") return "too_many_attempts";
  return "invalid_credentials";
}
