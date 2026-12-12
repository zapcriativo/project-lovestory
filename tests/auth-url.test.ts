import { describe, expect, it } from "vitest";
import { decideUrlLogin } from "@/components/auth-url";

const base = { wants: true, hasValidNext: false, ageOpen: false, ageWasShown: false };

describe("decideUrlLogin", () => {
  it("não faz nada sem entrar=1", () => {
    expect(decideUrlLogin({ ...base, wants: false })).toBe("none");
  });
  it("espera o 18+ enquanto o portão está aberto", () => {
    expect(decideUrlLogin({ ...base, ageOpen: true, ageWasShown: true, hasValidNext: true })).toBe("wait");
  });
  it("depois do 18+, entrar=1 sem next só limpa a URL", () => {
    expect(decideUrlLogin({ ...base, ageWasShown: true })).toBe("clean");
  });
  it("depois do 18+, redirecionamento com next válido abre o login", () => {
    expect(decideUrlLogin({ ...base, ageWasShown: true, hasValidNext: true })).toBe("open");
  });
  it("quem já tinha o 18+ e pede entrar=1 abre o login", () => {
    expect(decideUrlLogin(base)).toBe("open");
  });
});
