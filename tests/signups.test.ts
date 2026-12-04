import { afterEach, describe, expect, it } from "vitest";
import { signupsOpen, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { signUpErrorMessage } from "@/lib/auth-errors";

const original = process.env.SIGNUPS_OPEN;
afterEach(() => {
  if (original === undefined) delete process.env.SIGNUPS_OPEN;
  else process.env.SIGNUPS_OPEN = original;
});

describe("signupsOpen", () => {
  it("fechado por padrão", () => {
    delete process.env.SIGNUPS_OPEN;
    expect(signupsOpen()).toBe(false);
  });
  it("só abre com exatamente \"true\"", () => {
    for (const v of ["", "false", "TRUE", "1", "yes", " true"]) {
      process.env.SIGNUPS_OPEN = v;
      expect(signupsOpen()).toBe(false);
    }
    process.env.SIGNUPS_OPEN = "true";
    expect(signupsOpen()).toBe(true);
  });
  it("o código SIGNUPS_CLOSED mostra a mensagem de cadastros em breve", () => {
    expect(signUpErrorMessage({ status: "FORBIDDEN", body: { code: "SIGNUPS_CLOSED" } })).toBe(SIGNUPS_CLOSED_MESSAGE);
  });
});
