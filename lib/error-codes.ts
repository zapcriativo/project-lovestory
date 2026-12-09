// Códigos de erro/sucesso das actions de conta (cadastro, login, nome). A action devolve o CÓDIGO; quem mostra
// escolhe o texto no idioma da pessoa (catálogo de mensagens do front-end). `ERROR_MESSAGES_PT` guarda o texto
// original em pt-BR (idioma-fonte e contingência quando o catálogo não tem a chave).

export const ERROR_CODES = [
  "signups_closed",
  "display_name_required",
  "invalid_email",
  "password_too_short",
  "birth_date_required",
  "terms_required",
  "check_data",
  "underage",
  "password_required",
  "email_taken",
  "password_weak",
  "too_many_attempts",
  "signup_failed",
  "invalid_credentials",
  "display_name_length",
  "session_expired",
  "save_failed",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const SUCCESS_CODES = ["name_updated"] as const;
export type SuccessCode = (typeof SUCCESS_CODES)[number];

/** Texto original em pt-BR de cada código. */
export const ERROR_MESSAGES_PT: Record<ErrorCode | SuccessCode, string> = {
  signups_closed: "Novos cadastros serão liberados em breve. Quem já tem conta continua entrando normalmente.",
  display_name_required: "Conte como quer ser chamada(o).",
  invalid_email: "E-mail inválido.",
  password_too_short: "A senha precisa de pelo menos 8 caracteres.",
  birth_date_required: "Informe sua data de nascimento.",
  terms_required: "É preciso aceitar os termos e confirmar a maioridade.",
  check_data: "Confira os dados.",
  underage: "O Entrelinhas é exclusivo para maiores de 18 anos.",
  password_required: "Informe a senha.",
  email_taken: "Já existe uma conta com este e-mail.",
  password_weak: "Escolha uma senha mais forte.",
  too_many_attempts: "Muitas tentativas. Tente de novo em alguns minutos.",
  signup_failed: "Não foi possível criar a conta agora. Tente de novo.",
  invalid_credentials: "E-mail ou senha incorretos.",
  display_name_length: "Use entre 2 e 40 caracteres.",
  session_expired: "Sessão expirada. Entre novamente.",
  save_failed: "Não foi possível salvar.",
  name_updated: "Nome atualizado.",
};

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

/** Mensagem de validação (zod) que já é um código → ele mesmo; qualquer outra coisa → `fallback`. */
export function asErrorCode(value: unknown, fallback: ErrorCode = "check_data"): ErrorCode {
  return isErrorCode(value) ? value : fallback;
}
