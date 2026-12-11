// Actions de login/cadastro em modo pop-up (`inline=1`): não redirecionam, devolvem `done` + `next` seguro; sem `inline`
// mantêm o redirect. Também confirma 18+ sem navegar e o estado dos cadastros. Postgres LOCAL (db:pg:reset aplicado).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const url = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
if (!["127.0.0.1", "localhost"].includes(new URL(url).hostname)) throw new Error("Teste de integração só roda contra Postgres local.");
process.env.DATABASE_URL = url;
process.env.BETTER_AUTH_SECRET = "segredo-de-teste-local-com-mais-de-32-caracteres";
process.env.BETTER_AUTH_URL = "http://localhost:3100";
process.env.SIGNUPS_OPEN = "true";

const jar = vi.hoisted(() => ({ cookies: [] as { name: string; value: string }[] }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    set: (name: string, value: string) => jar.cookies.push({ name, value }),
    get: (name: string) => jar.cookies.find((c) => c.name === name),
    getAll: () => jar.cookies,
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const run = Date.now();
const email = (n: string) => `itest-act-${n}-${run}@entrelinhas.test`;
const PASSWORD = "senha-de-teste-123";
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const signupForm = (n: string, extra: Record<string, string> = {}) =>
  form({ display_name: "Teste", email: email(n), password: PASSWORD, birth_date: "1990-01-01", terms: "on", ...extra });

let actions: typeof import("@/lib/actions/auth");
let authDb: import("pg").Client;

beforeAll(async () => {
  actions = await import("@/lib/actions/auth");
  const pg = await import("pg");
  authDb = new pg.Client({ connectionString: url });
  await authDb.connect();
});

afterAll(async () => {
  await authDb.query("delete from users where email like $1", [`itest-act-%-${run}@entrelinhas.test`]);
  await authDb.query("delete from rate_limit where key like 'act:%'");
  await authDb.end();
  await (await import("@/lib/auth-db")).authPool.end();
});

describe("login e cadastro por pop-up", () => {
  it("cadastro inline: cria a conta, não redireciona e devolve done + next seguro", async () => {
    const res = await actions.signUp(null, signupForm("a", { inline: "1", next: "/historia/x?y=1" }));
    expect(res).toEqual({ done: "signed_up", next: "/historia/x?y=1" });
  });

  it("login inline: devolve done + next; next malicioso vira a home", async () => {
    expect(await actions.signIn(null, form({ email: email("a"), password: PASSWORD, inline: "1", next: "/categoria/c" }))).toEqual({ done: "signed_in", next: "/categoria/c" });
    for (const evil of ["//evil.com", "https://evil.com", "/\\evil.com", "javascript:alert(1)", ""]) {
      expect(await actions.signIn(null, form({ email: email("a"), password: PASSWORD, inline: "1", next: evil }))).toEqual({ done: "signed_in", next: "/" });
    }
  });

  it("login sem inline continua redirecionando (padrão: home)", async () => {
    await expect(actions.signIn(null, form({ email: email("a"), password: PASSWORD }))).rejects.toThrow("NEXT_REDIRECT:/");
    await expect(actions.signIn(null, form({ email: email("a"), password: PASSWORD, next: "/leituras" }))).rejects.toThrow("NEXT_REDIRECT:/leituras");
  });

  it("erros continuam sendo códigos, também no pop-up (sem done)", async () => {
    expect(await actions.signIn(null, form({ email: email("a"), password: "errada-errada", inline: "1" }))).toMatchObject({ error: "invalid_credentials" });
    expect(await actions.signIn(null, form({ email: "nao-e-email", password: "x", inline: "1" }))).toMatchObject({ error: "invalid_email" });
    expect(await actions.signUp(null, signupForm("menor", { inline: "1", birth_date: "2015-01-01" }))).toMatchObject({ error: "underage" });
    expect(await actions.signUp(null, signupForm("a", { inline: "1" }))).toMatchObject({ error: "email_taken" });
  });

  it("cadastros fechados: signups_closed no pop-up, e getSignupsOpen diz que está fechado", async () => {
    expect(await actions.getSignupsOpen()).toBe(true);
    process.env.SIGNUPS_OPEN = "false";
    try {
      expect(await actions.getSignupsOpen()).toBe(false);
      expect(await actions.signUp(null, signupForm("fechado", { inline: "1" }))).toMatchObject({ error: "signups_closed" });
    } finally {
      process.env.SIGNUPS_OPEN = "true";
    }
  });

  it("18+: acknowledgeAge grava o cookie e devolve ok sem navegar; confirmAge segue redirecionando", async () => {
    expect(await actions.acknowledgeAge()).toEqual({ ok: true });
    expect(jar.cookies.some((c) => c.name === "entrelinhas_18" && c.value === "1")).toBe(true);
    await expect(actions.confirmAge(form({ next: "/buscar" }))).rejects.toThrow("NEXT_REDIRECT:/buscar");
    await expect(actions.confirmAge(form({ next: "//evil.com" }))).rejects.toThrow("NEXT_REDIRECT:/");
  });
});
