import { describe, expect, it } from "vitest";
import { buildSignUpMeta, signInErrorMessage, signUpErrorMessage, SignUpRefusal } from "@/lib/auth-errors";
import { userIdFromSession } from "@/lib/auth-session";
import { asErrorCode, ERROR_CODES, ERROR_MESSAGES_PT, isErrorCode, SUCCESS_CODES } from "@/lib/error-codes";
import { SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { TOO_MANY_MESSAGE } from "@/lib/auth-rate-limit";

const today = new Date("2026-06-15T12:00:00");

describe("buildSignUpMeta", () => {
  it("aceita 18+ com termos e devolve só as três chaves", () => {
    const meta = buildSignUpMeta({ name: " Ana ", meta: { birth_date: "1990-01-01", terms_accepted: true, role: "admin" } }, today);
    expect(meta).toEqual({ display_name: "Ana", birth_date: "1990-01-01", terms_accepted: true });
  });
  it("recusa menor de 18", () => {
    expect(() => buildSignUpMeta({ name: "Ana", meta: { birth_date: "2010-01-01", terms_accepted: true } }, today)).toThrow(SignUpRefusal);
  });
  it("recusa exatamente 17 anos e 364 dias, aceita no aniversário de 18", () => {
    expect(() => buildSignUpMeta({ name: "Ana", meta: { birth_date: "2008-06-16", terms_accepted: true } }, today)).toThrow(/18 anos/);
    expect(buildSignUpMeta({ name: "Ana", meta: { birth_date: "2008-06-15", terms_accepted: true } }, today).birth_date).toBe("2008-06-15");
  });
  it("recusa sem data de nascimento ou formato inválido", () => {
    expect(() => buildSignUpMeta({ name: "Ana", meta: { terms_accepted: true } }, today)).toThrow(SignUpRefusal);
    expect(() => buildSignUpMeta({ name: "Ana", meta: { birth_date: "01/01/1990", terms_accepted: true } }, today)).toThrow(SignUpRefusal);
  });
  it("recusa sem aceite dos termos (inclusive string 'true')", () => {
    expect(() => buildSignUpMeta({ name: "Ana", meta: { birth_date: "1990-01-01" } }, today)).toThrow(/termos/);
    expect(() => buildSignUpMeta({ name: "Ana", meta: { birth_date: "1990-01-01", terms_accepted: "true" } }, today)).toThrow(/termos/);
  });
  it("recusa nome curto", () => {
    expect(() => buildSignUpMeta({ name: "A", meta: { birth_date: "1990-01-01", terms_accepted: true } }, today)).toThrow(SignUpRefusal);
  });
});

describe("códigos de erro (lib/error-codes.ts)", () => {
  it("cadastro devolve códigos, não texto", () => {
    expect(signUpErrorMessage({ body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" } })).toBe("email_taken");
    expect(signUpErrorMessage({ body: { code: "PASSWORD_TOO_SHORT" } })).toBe("password_weak");
    expect(signUpErrorMessage({ status: 429 })).toBe("too_many_attempts");
    expect(signUpErrorMessage(new Error("underage_or_missing_birth_date"))).toBe("underage");
    expect(signUpErrorMessage(new Error("terms_not_accepted"))).toBe("terms_required");
    expect(signUpErrorMessage(new Error("boom"))).toBe("signup_failed");
    expect(signUpErrorMessage(new SignUpRefusal("terms", "x"))).toBe("terms_required");
    expect(signUpErrorMessage(new SignUpRefusal("underage", "x"))).toBe("underage");
    expect(signUpErrorMessage(new SignUpRefusal("invalid", "x"))).toBe("display_name_required");
    expect(signUpErrorMessage({ body: { code: "SIGNUP_UNDERAGE" } })).toBe("underage");
  });
  it("login nunca revela se o e-mail existe", () => {
    expect(signInErrorMessage({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } })).toBe("invalid_credentials");
    expect(signInErrorMessage(null)).toBe("invalid_credentials");
    expect(signInErrorMessage({ status: 429 })).toBe("too_many_attempts");
  });
  it("todo código tem o texto original em pt-BR e as mensagens antigas continuam as mesmas", () => {
    for (const code of [...ERROR_CODES, ...SUCCESS_CODES]) expect(ERROR_MESSAGES_PT[code].length).toBeGreaterThan(3);
    expect(ERROR_MESSAGES_PT.underage).toBe("O Entrelinhas é exclusivo para maiores de 18 anos.");
    expect(ERROR_MESSAGES_PT.signups_closed).toBe(SIGNUPS_CLOSED_MESSAGE);
    expect(ERROR_MESSAGES_PT.too_many_attempts).toBe(TOO_MANY_MESSAGE);
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
  });
  it("asErrorCode aceita só código conhecido", () => {
    expect(asErrorCode("invalid_email")).toBe("invalid_email");
    expect(asErrorCode("E-mail inválido.")).toBe("check_data");
    expect(asErrorCode(undefined, "save_failed")).toBe("save_failed");
    expect(isErrorCode("nope")).toBe(false);
  });
});

describe("userIdFromSession", () => {
  it("lê o id ou devolve null", () => {
    expect(userIdFromSession({ user: { id: "abc" } })).toBe("abc");
    expect(userIdFromSession(null)).toBeNull();
    expect(userIdFromSession({ user: null })).toBeNull();
    expect(userIdFromSession({ user: { id: "" } })).toBeNull();
  });
});
