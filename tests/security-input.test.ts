import { describe, expect, it } from "vitest";
import { clientIpFromHeaders, trustedIpHeaders } from "@/lib/client-ip";
import { consume, rateLimitKeys } from "@/lib/auth-rate-limit";
import { stripControlChars } from "@/lib/sanitize";

const h = (o: Record<string, string>) => new Headers(o);

describe("IP confiável", () => {
  it("sem TRUST_PROXY=true nenhum cabeçalho é lido (X-Forwarded-For forjado é ignorado)", () => {
    expect(trustedIpHeaders({})).toEqual([]);
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6" }), {})).toBeNull();
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6" }), { TRUST_PROXY: "false" })).toBeNull();
  });
  it("com TRUST_PROXY=true usa x-forwarded-for (primeiro IP) por padrão", () => {
    const env = { TRUST_PROXY: "true" };
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" }), env)).toBe("203.0.113.9");
  });
  it("TRUSTED_IP_HEADER escolhe o cabeçalho e ignora os outros", () => {
    const env = { TRUST_PROXY: "true", TRUSTED_IP_HEADER: "X-Real-IP" };
    expect(trustedIpHeaders(env)).toEqual(["x-real-ip"]);
    expect(clientIpFromHeaders(h({ "x-real-ip": "198.51.100.7", "x-forwarded-for": "6.6.6.6" }), env)).toBe("198.51.100.7");
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "6.6.6.6" }), env)).toBeNull();
  });
  it("valor que não é IP é descartado", () => {
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "lixo" }), { TRUST_PROXY: "true" })).toBeNull();
    expect(clientIpFromHeaders(h({ "x-forwarded-for": "2001:DB8::1" }), { TRUST_PROXY: "true" })).toBe("2001:db8::1");
  });
});

describe("chaves do limite de tentativas", () => {
  it("e-mail normalizado: maiúsculas e espaços caem no mesmo balde; sem e-mail em claro", () => {
    const a = rateLimitKeys("signin", " Ana@X.com ", "1.1.1.1");
    const b = rateLimitKeys("signin", "ana@x.com", "1.1.1.1");
    expect(a).toEqual(b);
    expect(a[0].key).not.toContain("ana");
  });
  it("com IP: balde e-mail+IP e balde por IP; IPs diferentes não dividem balde", () => {
    const [e1, ip1] = rateLimitKeys("signin", "a@x.com", "1.1.1.1");
    const [e2] = rateLimitKeys("signin", "a@x.com", "2.2.2.2");
    expect(ip1.key).toBe("act:signin:ip:1.1.1.1");
    expect(e1.key).not.toBe(e2.key);
  });
  it("sem IP: só o balde por e-mail (nunca um balde global)", () => {
    const keys = rateLimitKeys("signin", "a@x.com", null);
    expect(keys).toHaveLength(1);
    expect(keys[0].key).not.toBe(rateLimitKeys("signin", "b@x.com", null)[0].key);
  });
  it("entrar e criar conta têm baldes separados", () => {
    expect(rateLimitKeys("signin", "a@x.com", null)[0].key).not.toBe(rateLimitKeys("signup", "a@x.com", null)[0].key);
  });
});

describe("consume (janela fixa)", () => {
  // Banco falso que reproduz a semântica do upsert.
  const fake = () => {
    const rows = new Map<string, { count: number; last_request: number }>();
    return {
      query: async (_sql: string, [key, now, windowMs]: unknown[]) => {
        const cur = rows.get(key as string);
        if (!cur || cur.last_request <= (now as number) - (windowMs as number)) rows.set(key as string, { count: 1, last_request: now as number });
        else cur.count += 1;
        const r = rows.get(key as string)!;
        return { rows: [{ count: r.count, last_request: String(r.last_request) }] };
      },
    };
  };
  it("bloqueia na 6ª tentativa e libera depois da janela", async () => {
    const db = fake();
    const t0 = 1_000_000;
    for (let i = 0; i < 5; i++) expect((await consume(db, "k", 5, 600, t0 + i)).allowed).toBe(true);
    const blocked = await consume(db, "k", 5, 600, t0 + 10);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect((await consume(db, "k", 5, 600, t0 + 600_001)).allowed).toBe(true);
  });
});

describe("stripControlChars", () => {
  it("remove NUL e controles; mantém acentos", () => {
    expect(stripControlChars("a\u0000b\u001fc\u007f")).toBe("abc");
    expect(stripControlChars("amor\ne  paixão")).toBe("amor e  paixão");
    expect(stripControlChars("\u0000")).toBe("");
  });
});
