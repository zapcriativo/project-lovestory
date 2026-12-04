import { describe, expect, it } from "vitest";
import { buildSignUpMeta, signInErrorMessage, signUpErrorMessage, SignUpRefusal } from "@/lib/auth-errors";
import { userIdFromSession } from "@/lib/auth-session";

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

describe("mensagens de erro", () => {
  it("cadastro", () => {
    expect(signUpErrorMessage({ body: { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" } })).toBe("Já existe uma conta com este e-mail.");
    expect(signUpErrorMessage({ body: { code: "PASSWORD_TOO_SHORT" } })).toBe("Escolha uma senha mais forte.");
    expect(signUpErrorMessage({ status: 429 })).toMatch(/Muitas tentativas/);
    expect(signUpErrorMessage(new Error("underage_or_missing_birth_date"))).toMatch(/18 anos/);
    expect(signUpErrorMessage(new Error("boom"))).toBe("Não foi possível criar a conta agora. Tente de novo.");
    expect(signUpErrorMessage(new SignUpRefusal("terms", "x"))).toBe("x");
  });
  it("login nunca revela se o e-mail existe", () => {
    expect(signInErrorMessage({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } })).toBe("E-mail ou senha incorretos.");
    expect(signInErrorMessage(null)).toBe("E-mail ou senha incorretos.");
    expect(signInErrorMessage({ status: 429 })).toMatch(/Muitas tentativas/);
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
