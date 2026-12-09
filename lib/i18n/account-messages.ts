// Texto das mensagens de conta (cadastro, login, nome) a partir do CÓDIGO que a action devolve (lib/error-codes.ts).
// Código desconhecido cai numa mensagem genérica; nunca mostra o código cru.
import { isErrorCode, SUCCESS_CODES, type SuccessCode } from "@/lib/error-codes";
import type { MessageKey, Translator } from "@/lib/i18n/translate";

export function errorText(t: Translator, code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  return t(isErrorCode(code) ? (`errors.${code}` as MessageKey) : "errors.generic");
}

function isSuccessCode(value: unknown): value is SuccessCode {
  return typeof value === "string" && (SUCCESS_CODES as readonly string[]).includes(value);
}

export function successText(t: Translator, code: string | null | undefined): string | undefined {
  if (!code) return undefined;
  return isSuccessCode(code) ? t(`success.${code}` as MessageKey) : t("errors.generic");
}
