// "Tornar Premium" (Premium concedido pelo admin) contra o Postgres LOCAL (db:pg:reset aplicado).
// Rodar: pnpm test:integration. Fixtures com prefixo único por execução, removidas no fim.
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const appUrl = process.env.DATABASE_URL_APP || "postgres://app_authenticator:dev-authenticator-local@127.0.0.1:56432/entrelinhas";
const svcUrl = process.env.DATABASE_URL_SERVICE || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";
const authUrl = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
for (const u of [appUrl, svcUrl, authUrl]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("Teste de integração só roda contra Postgres local.");
}
process.env.DATABASE_URL_APP = appUrl;
process.env.DATABASE_URL_SERVICE = svcUrl;
process.env.DATABASE_POOL_MAX = "1";

const session = vi.hoisted(() => ({ userId: null as string | null }));
vi.mock("@/lib/auth-session", () => ({
  getSession: async () => (session.userId ? { user: { id: session.userId, email: `${session.userId}@itest.test` } } : null),
  getSessionUserId: async () => session.userId,
  userIdFromSession: (s: { user?: { id?: string } } | null) => s?.user?.id ?? null,
  isSessionOrphaned: async () => false,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));

import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

let db: typeof import("@/lib/db/client");
let data: typeof import("@/lib/data");
let users: typeof import("@/lib/actions/admin-users");
let billing: typeof import("@/lib/billing");
let authPool: PgPool;

const run = Date.now();
const email = (n: string) => `itest-pg-${n}-${run}@entrelinhas.test`;
const ids = { admin: randomUUID(), reader: randomUUID(), subscriber: randomUUID() };
const storyId = randomUUID();
const BODY = Array.from({ length: 12 }, (_, i) => `Parágrafo ${i + 1} da história de teste, com algumas palavras para contar.`).join("\n\n");

async function redirectedTo(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
  } catch (e) {
    const m = /NEXT_REDIRECT:(.+)/.exec(e instanceof Error ? e.message : "");
    if (m) return m[1];
    throw e;
  }
  return null;
}
const svc = <T>(fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withServiceDb(fn);
const accessOf = async (userId: string) =>
  (await db.withViewer(userId, (tx) => tx.execute<{ a: string }>(sql`select public.story_access(${storyId}::uuid) as a`))).rows[0].a;

beforeAll(async () => {
  db = await import("@/lib/db/client");
  data = await import("@/lib/data");
  users = await import("@/lib/actions/admin-users");
  billing = await import("@/lib/billing");
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });
  for (const [k, id] of Object.entries(ids)) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email(k),
      JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: `PG ${k} ${run}` }),
    ]);
  }
  await svc(async (tx) => {
    await tx.execute(sql`update public.profiles set role = 'admin' where id = ${ids.admin}`);
    await tx.execute(sql`insert into public.stories (id, slug, title, status, publish_at)
      values (${storyId}, ${`itest-pg-${run}`}, 'Premium itest', 'published', now() - interval '1 day')`);
    await tx.execute(sql`insert into public.story_contents (story_id, body) values (${storyId}, ${BODY})`);
  });
});

afterAll(async () => {
  await svc((tx) => tx.execute(sql`delete from public.stories where id = ${storyId}`));
  await authPool.query("delete from users where email like $1", [`itest-pg-%-${run}@entrelinhas.test`]);
  await authPool.end();
  await db.closeDbPools();
});

describe("Tornar Premium (premium_grants)", () => {
  it("leitora comum não lista nem concede (redireciona e nada muda)", async () => {
    session.userId = ids.reader;
    expect(await redirectedTo(users.listUsersForAdmin({}))).toBe("/descobrir");
    expect(await redirectedTo(users.setPremiumGrant(ids.reader, true))).toBe("/descobrir");
    expect(await accessOf(ids.reader)).toBe("sample");
  });

  it("admin lista com busca por nome/e-mail e paginação", async () => {
    session.userId = ids.admin;
    const byEmail = await users.listUsersForAdmin({ q: email("reader") });
    expect(byEmail.ok).toBe(true);
    if (!byEmail.ok) return;
    expect(byEmail.total).toBe(1);
    expect(byEmail.users[0]).toMatchObject({ id: ids.reader, email: email("reader"), role: "reader", premiumGranted: false, hasSubscription: false, subscriptionStatus: null });

    const byName = await users.listUsersForAdmin({ q: `pg SUBSCRIBER ${run}` });
    expect(byName.ok && byName.users.map((u) => u.id)).toEqual([ids.subscriber]);

    const all = await users.listUsersForAdmin({ q: `-${run}@entrelinhas.test` });
    expect(all.ok && all.total).toBe(3);
    const beyond = await users.listUsersForAdmin({ q: `-${run}@entrelinhas.test`, page: 99 });
    expect(beyond.ok && [beyond.users.length, beyond.total]).toEqual([0, 3]);

    expect(await users.listUsersForAdmin({ page: 0 })).toEqual({ ok: false, error: "Dados inválidos." });
  });

  it("admin concede: conta vira Premium (premiumSource 'grant') e lê inteira; retira: volta à amostra", async () => {
    session.userId = ids.admin;
    expect(await users.setPremiumGrant("nao-e-uuid", true)).toEqual({ ok: false, error: "Dados inválidos." });
    expect(await users.setPremiumGrant(randomUUID(), true)).toEqual({ ok: false, error: "Conta não encontrada." });
    expect(await users.setPremiumGrant(ids.reader, true)).toEqual({ ok: true });

    const listed = await users.listUsersForAdmin({ q: email("reader") });
    expect(listed.ok && listed.users[0].premiumGranted).toBe(true);

    session.userId = ids.reader;
    const v = await data.getViewer();
    expect([v?.hasPremium, v?.premiumSource]).toEqual([true, "grant"]);
    expect(await accessOf(ids.reader)).toBe("full");
    // Sem assinatura: cancelar não tem o que cancelar (volta para /assinatura sem chamar o billing).
    const billingActions = await import("@/lib/actions/billing");
    expect(await redirectedTo(billingActions.cancelSubscription())).toBe("/assinatura");

    session.userId = ids.admin;
    expect(await users.setPremiumGrant(ids.reader, false)).toEqual({ ok: true });
    expect(await accessOf(ids.reader)).toBe("sample");
  });

  it("assinatura e concessão são independentes; o billing não apaga a concessão", async () => {
    session.userId = ids.admin;
    await billing.applyBillingEvent({
      provider: "fake",
      providerRef: `itest-${run}`,
      userId: ids.subscriber,
      status: "active",
      currentPeriodEnd: new Date(Date.now() + 30 * 86400_000),
      cancelAtPeriodEnd: false,
    });
    expect(await users.setPremiumGrant(ids.subscriber, true)).toEqual({ ok: true });
    session.userId = ids.subscriber;
    expect((await data.getViewer())?.premiumSource).toBe("subscription");

    // Assinatura expira pelo billing: a concessão continua.
    await billing.applyBillingEvent({
      provider: "fake",
      providerRef: `itest-${run}`,
      userId: ids.subscriber,
      status: "expired",
      currentPeriodEnd: new Date(Date.now() - 60_000),
      cancelAtPeriodEnd: false,
    });
    expect((await data.getViewer())?.premiumSource).toBe("grant");
    expect(await accessOf(ids.subscriber)).toBe("full");

    session.userId = ids.admin;
    const row = await users.listUsersForAdmin({ q: email("subscriber") });
    expect(row.ok && row.users[0]).toMatchObject({ premiumGranted: true, hasSubscription: false, subscriptionStatus: "expired" });

    // Retirar a concessão não mexe na assinatura.
    expect(await users.setPremiumGrant(ids.subscriber, false)).toEqual({ ok: true });
    const sub = await svc((tx) => tx.execute<{ status: string }>(sql`select status from public.subscriptions where user_id = ${ids.subscriber}`));
    expect(sub.rows[0].status).toBe("expired");
    expect(await accessOf(ids.subscriber)).toBe("sample");
  });
});
