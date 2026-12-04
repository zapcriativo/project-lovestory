import { describe, expect, it } from "vitest";
import { pgPoolConfig, pgSslFromEnv } from "@/lib/db/ssl";

describe("DATABASE_SSL", () => {
  it("vazio e disable = sem SSL", () => {
    expect(pgSslFromEnv({})).toBe(false);
    expect(pgSslFromEnv({ DATABASE_SSL: "disable" })).toBe(false);
  });
  it("require criptografa sem validar certificado; verify valida", () => {
    expect(pgSslFromEnv({ DATABASE_SSL: "require" })).toEqual({ rejectUnauthorized: false });
    expect(pgSslFromEnv({ DATABASE_SSL: "verify" })).toEqual({ rejectUnauthorized: true });
  });
  it("valor desconhecido falha", () => {
    expect(() => pgSslFromEnv({ DATABASE_SSL: "talvez" })).toThrow();
  });
  it("remove sslmode da URL e aplica ssl", () => {
    const c = pgPoolConfig("postgres://u:p@h:5432/d?sslmode=require", { DATABASE_SSL: "require" });
    expect(c.connectionString).not.toContain("sslmode");
    expect(c).toHaveProperty("ssl", { rejectUnauthorized: false });
  });
  it("local não ganha ssl", () => {
    expect(pgPoolConfig("postgres://u:p@127.0.0.1:56432/d", {})).toEqual({ connectionString: "postgres://u:p@127.0.0.1:56432/d" });
  });
});
