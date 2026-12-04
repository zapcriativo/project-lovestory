// Integração do login contra o Postgres LOCAL (db:pg:reset aplicado). Rodar: pnpm test:integration
// Usa o login app_auth em DATABASE_URL (padrão: o de desenvolvimento do docker-compose.db.yml).
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const url = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
const host = new URL(url).hostname;
if (!["127.0.0.1", "localhost"].includes(host)) throw new Error("Teste de integração só roda contra Postgres local.");
process.env.DATABASE_URL = url;
process.env.BETTER_AUTH_SECRET = "segredo-de-teste-local-com-mais-de-32-caracteres";
process.env.BETTER_AUTH_URL = "http://localhost:3100";
process.env.SIGNUPS_OPEN = "true"; // os testes de cadastro abaixo precisam dele aberto; o bloco "cadastros fechados" fecha por conta própria

const svcUrl = process.env.SEED_SERVICE_DATABASE_URL || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";
const run = Date.now();
const email = (n: string) => `itest-${n}-${run}@entrelinhas.test`;
const PASSWORD = "senha-de-teste-123";

type Auth = typeof import("@/lib/auth").auth;
let auth: Auth;
let pgMod: typeof import("pg");
let authDb: import("pg").Client;
let svcDb: import("pg").Client;

async function signUp(n: string, over: Record<string, unknown> = {}, meta: Record<string, unknown> = {}) {
  return auth.api.signUpEmail({
    body: {
      email: email(n),
      password: PASSWORD,
      name: "Teste",
      raw_user_meta_data: { birth_date: "1990-01-01", terms_accepted: true, ...meta },
      ...over,
    } as never,
  });
}
const userRows = async (n: string) => (await authDb.query("select id, raw_user_meta_data from users where email = $1", [email(n)])).rows;
const profile = async (id: string) => {
  await svcDb.query("begin");
  await svcDb.query("set local role service_role");
  const { rows } = await svcDb.query("select * from public.profiles where id = $1", [id]);
  await svcDb.query("commit");
  return rows[0];
};

beforeAll(async () => {
  ({ auth } = await import("@/lib/auth"));
  pgMod = await import("pg");
  authDb = new pgMod.Client({ connectionString: url });
  svcDb = new pgMod.Client({ connectionString: svcUrl });
  await authDb.connect();
  await svcDb.connect();
});

afterAll(async () => {
  await authDb.query("delete from users where email like $1", [`itest-%-${run}@entrelinhas.test`]);
  await authDb.end();
  await svcDb.end();
  await (await import("@/lib/auth-db")).authPool.end();
});

describe("cadastro", () => {
  it("(a) 18+ com termos cria usuária e perfil self_declared/reader", async () => {
    const res = await signUp("ok");
    expect(res.user.email).toBe(email("ok"));
    const [u] = await userRows("ok");
    expect(u.raw_user_meta_data).toEqual({ display_name: "Teste", birth_date: "1990-01-01", terms_accepted: true });
    const p = await profile(u.id);
    expect(p.display_name).toBe("Teste");
    expect(p.adult_confirmed_at).toBeTruthy();
    expect(p.terms_accepted_at).toBeTruthy();
    expect(p.age_verification_status).toBe("self_declared");
    expect(p.role).toBe("reader");
  });

  it("(b) menor de 18 é recusado e nada é gravado", async () => {
    await expect(signUp("menor", {}, { birth_date: "2015-01-01" })).rejects.toThrow();
    expect(await userRows("menor")).toHaveLength(0);
  });

  it("(c) sem termos é recusado e nada é gravado", async () => {
    await expect(signUp("semtermos", {}, { terms_accepted: false })).rejects.toThrow();
    await expect(signUp("semtermos", { raw_user_meta_data: { birth_date: "1990-01-01" } })).rejects.toThrow();
    expect(await userRows("semtermos")).toHaveLength(0);
  });

  it("(e) role enviado no cadastro nunca promove", async () => {
    await signUp("role", {}, { role: "admin", app_role: "admin" });
    const [u] = await userRows("role");
    expect(u.raw_user_meta_data).not.toHaveProperty("role");
    expect((await profile(u.id)).role).toBe("reader");
  });

  it("e-mail repetido é recusado", async () => {
    await expect(signUp("ok")).rejects.toMatchObject({ body: { code: expect.stringContaining("USER_ALREADY_EXISTS") } });
  });

  it("defesa em profundidade: o gatilho do banco recusa menor mesmo sem passar pelo servidor", async () => {
    await expect(
      authDb.query("insert into users (email, name, raw_user_meta_data) values ($1, 'x', $2::jsonb)", [
        email("direto"),
        JSON.stringify({ birth_date: "2015-01-01", terms_accepted: true }),
      ]),
    ).rejects.toMatchObject({ code: "P0001" });
  });
});

describe("cadastros fechados (SIGNUPS_OPEN != true)", () => {
  const withSignups = async (value: string | undefined, fn: () => Promise<void>) => {
    const old = process.env.SIGNUPS_OPEN;
    if (value === undefined) delete process.env.SIGNUPS_OPEN;
    else process.env.SIGNUPS_OPEN = value;
    try {
      await fn();
    } finally {
      process.env.SIGNUPS_OPEN = old;
    }
  };

  it("a API do Better Auth recusa o cadastro (FORBIDDEN/SIGNUPS_CLOSED) e nada é gravado", async () => {
    for (const v of [undefined, "", "false", "1"]) {
      await withSignups(v, async () => {
        await expect(signUp("fechado")).rejects.toMatchObject({ status: "FORBIDDEN", body: { code: "SIGNUPS_CLOSED" } });
      });
    }
    expect(await userRows("fechado")).toHaveLength(0);
  });

  it("o endpoint HTTP /api/auth/sign-up/email também recusa", async () => {
    await withSignups(undefined, async () => {
      const res = await auth.handler(
        new Request("http://localhost:3100/api/auth/sign-up/email", {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3100" },
          body: JSON.stringify({ email: email("http"), password: PASSWORD, name: "Teste", raw_user_meta_data: { birth_date: "1990-01-01", terms_accepted: true } }),
        }),
      );
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("SIGNUPS_CLOSED");
    });
    expect(await userRows("http")).toHaveLength(0);
  });

  it("quem já tem conta continua entrando com o cadastro fechado", async () => {
    await withSignups(undefined, async () => {
      const res = await auth.api.signInEmail({ body: { email: email("ok"), password: PASSWORD }, asResponse: true });
      expect(res.status).toBe(200);
    });
  });

  it("com SIGNUPS_OPEN=true o cadastro volta a funcionar", async () => {
    await withSignups("true", async () => {
      const res = await signUp("reaberto");
      expect(res.user.email).toBe(email("reaberto"));
    });
  });
});

describe("login e sessão", () => {
  it("(d) senha errada é recusada", async () => {
    await expect(auth.api.signInEmail({ body: { email: email("ok"), password: "errada-errada" } })).rejects.toMatchObject({ status: "UNAUTHORIZED" });
  });

  it("senha certa abre sessão e o cookie devolve a mesma pessoa", async () => {
    const res = await auth.api.signInEmail({ body: { email: email("ok"), password: PASSWORD }, asResponse: true });
    expect(res.status).toBe(200);
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    expect(cookie).toContain("better-auth.session_token");
    const session = await auth.api.getSession({ headers: new Headers({ cookie }) });
    expect(session?.user.email).toBe(email("ok"));
    // sair invalida
    await auth.api.signOut({ headers: new Headers({ cookie }) });
    expect(await auth.api.getSession({ headers: new Headers({ cookie }) })).toBeNull();
  });

  it("(f) sessão inválida ou ausente → sem usuária", async () => {
    expect(await auth.api.getSession({ headers: new Headers({ cookie: "better-auth.session_token=lixo.assinatura" }) })).toBeNull();
    expect(await auth.api.getSession({ headers: new Headers() })).toBeNull();
  });

  it("perfil inexistente é sessão órfã", async () => {
    const { isSessionOrphaned } = await import("@/lib/auth-session");
    const [u] = await userRows("ok");
    expect(await isSessionOrphaned(u.id)).toBe(false);
    expect(await isSessionOrphaned("00000000-0000-0000-0000-000000000000")).toBe(true);
  });
});

describe("limite de tentativas das actions (Postgres)", () => {
  it("5 tentativas passam e a 6ª é bloqueada, por e-mail+IP; outro IP e outro e-mail têm cota própria; sucesso zera", async () => {
    const rl = await import("@/lib/auth-rate-limit");
    const e = `rl-${run}@entrelinhas.test`;
    for (let i = 0; i < 5; i++) await rl.enforceAuthRateLimit("signin", e, "198.51.100.1");
    await expect(rl.enforceAuthRateLimit("signin", e, "198.51.100.1")).rejects.toBeInstanceOf(rl.RateLimitedError);
    // mesmo e-mail em outro IP, e outro e-mail no mesmo IP: não bloqueados
    await expect(rl.enforceAuthRateLimit("signin", e, "198.51.100.2")).resolves.toBeUndefined();
    await expect(rl.enforceAuthRateLimit("signin", `outro-${e}`, "198.51.100.1")).resolves.toBeUndefined();
    // sem IP (dev): balde por e-mail
    for (let i = 0; i < 5; i++) await rl.enforceAuthRateLimit("signin", e, null);
    await expect(rl.enforceAuthRateLimit("signin", e, null)).rejects.toBeInstanceOf(rl.RateLimitedError);
    await expect(rl.enforceAuthRateLimit("signin", `x-${e}`, null)).resolves.toBeUndefined();
    // login certo limpa o balde e-mail+IP
    await rl.clearEmailBucket("signin", e, "198.51.100.1");
    await expect(rl.enforceAuthRateLimit("signin", e, "198.51.100.1")).resolves.toBeUndefined();
    await authDb.query("delete from rate_limit where key like 'act:%'");
  });
});

describe("update-user", () => {
  it("(BUG 4) recusa raw_user_meta_data e não grava; atualizar o nome continua valendo", async () => {
    const res = await auth.api.signInEmail({ body: { email: email("ok"), password: PASSWORD }, asResponse: true });
    const cookie = res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const [u] = await userRows("ok");
    const before = JSON.stringify(u.raw_user_meta_data);
    await expect(
      auth.api.updateUser({ body: { name: "Nova", raw_user_meta_data: { role: "admin", birth_date: "1900-01-01" } } as never, headers: new Headers({ cookie }) }),
    ).rejects.toMatchObject({ status: "BAD_REQUEST" });
    expect(JSON.stringify((await userRows("ok"))[0].raw_user_meta_data)).toBe(before);
    await auth.api.updateUser({ body: { name: "Nova" }, headers: new Headers({ cookie }) });
    expect((await authDb.query("select name from users where id = $1", [u.id])).rows[0].name).toBe("Nova");
  });
});
