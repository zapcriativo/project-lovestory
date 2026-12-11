// Integração da camada de dados (Drizzle + RLS) contra o Postgres LOCAL (db:pg:reset aplicado).
// Rodar: pnpm test:integration. Cria fixtures com prefixo único por execução e remove tudo no fim.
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
// Pool de 1 conexão: força a MESMA conexão a atender pessoas diferentes em sequência (prova de que nada vaza).
process.env.DATABASE_POOL_MAX = "1";

// Sessão controlada pelo teste (o Better Auth já tem teste próprio em auth.itest.ts).
const session = vi.hoisted(() => ({ userId: null as string | null, orphaned: false }));
vi.mock("@/lib/auth-session", () => ({
  getSession: async () => (session.userId ? { user: { id: session.userId, email: `${session.userId}@itest.test` } } : null),
  getSessionUserId: async () => session.userId,
  userIdFromSession: (s: { user?: { id?: string } } | null) => s?.user?.id ?? null,
  isSessionOrphaned: async () => session.orphaned,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

type DbMod = typeof import("@/lib/db/client");
type DataMod = typeof import("@/lib/data");
let db: DbMod;
let data: DataMod;
let authPool: PgPool;

const run = Date.now();
const RUN = String(run);
const MARKER = `FINAL-SECRETO-${RUN}`;
const email = (n: string) => `itest-data-${n}-${run}@entrelinhas.test`;

// 8 parágrafos de ~100 caracteres: a amostra (~25%) fica com os 2 primeiros; o marcador só existe no último.
const body = Array.from({ length: 8 }, (_, i) => (i === 7 ? `${MARKER} ` : "") + `Parágrafo ${i + 1}.`.padEnd(99, " x") + ".").join("\n\n");

const ids = {
  free1: randomUUID(),
  free2: randomUUID(),
  premium: randomUUID(),
  expired: randomUUID(),
  paid: randomUUID(), // lançada, só amostra para conta grátis
  always: randomUUID(), // sempre grátis
  monthly: randomUUID(), // grátis do mês (janela aberta agora)
  oldMonthly: randomUUID(), // já foi grátis do mês (janela passada)
  future: randomUUID(), // agendada
  draft: randomUUID(),
  charBR: randomUUID(),
  charUS: randomUUID(),
  tagStyle: randomUUID(),
  tagRep: randomUUID(),
};
const slug = (n: string) => `itest-${RUN}-${n}`;
let savedWindows: Record<string, unknown>[] = [];

beforeAll(async () => {
  db = await import("@/lib/db/client");
  data = await import("@/lib/data");
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });

  // Usuárias (o gatilho cria o perfil 18+).
  for (const [k, id] of [["free1", ids.free1], ["free2", ids.free2], ["premium", ids.premium], ["expired", ids.expired]] as const) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email(k),
      JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: k }),
    ]);
  }

  await db.withServiceDb(async (tx) => {
    // A exclusão de janelas sobrepostas é global: guarda as existentes (seed) e devolve no fim.
    savedWindows = (await tx.execute(sql`select * from public.monthly_free_stories`)).rows as Record<string, unknown>[];
    await tx.execute(sql`delete from public.monthly_free_stories`);

    await tx.execute(sql`insert into public.tags (id, slug, name, kind, sort_order) values
      (${ids.tagStyle}, ${slug("estilo")}, 'Estilo teste', 'style', 900), (${ids.tagRep}, ${slug("rep")}, 'Rep teste', 'representation', 901)`);
    await tx.execute(sql`insert into public.stories (id, slug, title, synopsis, status, publish_at, always_free) values
      (${ids.paid}, ${slug("paga")}, ${"Paga " + RUN}, ${"sinopse com bruma" + RUN}, 'published', now() - interval '3 days', false),
      (${ids.always}, ${slug("sempre")}, ${"Sempre " + RUN}, 'x', 'published', now() - interval '7 days', true),
      (${ids.monthly}, ${slug("mes")}, ${"Mes " + RUN}, 'x', 'published', now() - interval '20 days', false),
      (${ids.oldMonthly}, ${slug("antiga")}, ${"Antiga " + RUN}, 'x', 'published', now() - interval '60 days', false),
      (${ids.future}, ${slug("agendada")}, ${"Agendada " + RUN}, 'x', 'published', now() + interval '2 days', false),
      (${ids.draft}, ${slug("rascunho")}, ${"Rascunho " + RUN}, 'x', 'draft', now() - interval '1 day', false)`);
    await tx.execute(sql`insert into public.story_contents (story_id, body)
      select id, ${body} from public.stories where slug like ${`itest-${RUN}-%`}`);
    await tx.execute(sql`insert into public.story_assets (story_id, kind, path) values
      (${ids.paid}, 'image', ${ids.paid + "/cena.webp"}), (${ids.always}, 'image', ${ids.always + "/cena.webp"}),
      (${ids.monthly}, 'image', ${ids.monthly + "/cena.webp"}), (${ids.oldMonthly}, 'image', ${ids.oldMonthly + "/cena.webp"})`);
    await tx.execute(sql`insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
      (${ids.monthly}, now() - interval '5 days', now() + interval '20 days'),
      (${ids.oldMonthly}, now() - interval '50 days', now() - interval '20 days')`);
    await tx.execute(sql`insert into public.story_tags (story_id, tag_id) values
      (${ids.paid}, ${ids.tagStyle}), (${ids.paid}, ${ids.tagRep}), (${ids.always}, ${ids.tagRep})`);
    await tx.execute(sql`insert into public.characters (id, slug, name, kind, origin_country, age, status) values
      (${ids.charBR}, ${slug("br")}, ${"Personagem BR " + RUN}, 'individual', 'BR', 30, 'published'),
      (${ids.charUS}, ${slug("us")}, ${"Personagem US " + RUN}, 'individual', 'US', 31, 'published')`);
    await tx.execute(sql`insert into public.story_characters (story_id, character_id, role) values
      (${ids.paid}, ${ids.charBR}, 'protagonist'), (${ids.always}, ${ids.charUS}, 'protagonist')`);
  });

  // Premium ativa e expirada pelo mesmo caminho do webhook.
  const { applyBillingEvent } = await import("@/lib/billing");
  const inDays = (d: number) => new Date(Date.now() + d * 86400_000);
  await applyBillingEvent({ userId: ids.premium, provider: "fake", providerRef: "r1", status: "active", currentPeriodEnd: inDays(30), cancelAtPeriodEnd: false });
  await applyBillingEvent({ userId: ids.expired, provider: "fake", providerRef: "r2", status: "expired", currentPeriodEnd: inDays(-1), cancelAtPeriodEnd: false });
});

afterAll(async () => {
  await db.withServiceDb(async (tx) => {
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`delete from public.stories where slug like ${`itest-${RUN}-%`}`);
    await tx.execute(sql`delete from public.series where slug like ${`itest-${RUN}-%`}`);
    await tx.execute(sql`delete from public.categories where slug like ${`itest-${RUN}-%`}`);
    await tx.execute(sql`delete from public.characters where slug like ${`itest-${RUN}-%`}`);
    await tx.execute(sql`delete from public.tags where slug like ${`itest-${RUN}-%`}`);
    for (const w of savedWindows) {
      await tx.execute(sql`insert into public.monthly_free_stories (id, story_id, starts_at, ends_at, created_by, created_at)
        values (${w.id}, ${w.story_id}, ${new Date(w.starts_at as string).toISOString()}, ${new Date(w.ends_at as string).toISOString()}, ${w.created_by ?? null}, ${new Date(w.created_at as string).toISOString()})`);
    }
  });
  await authPool.query("delete from users where email like $1", [`itest-data-%-${run}@entrelinhas.test`]);
  await authPool.end();
  await db.closeDbPools();
});

const as = <T>(userId: string | null, fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withViewer(userId, fn);
const count = async (userId: string | null, table: string, where = "true") =>
  as(userId, async (tx) => Number((await tx.execute(sql.raw(`select count(*)::int as n from public.${table} where ${where}`))).rows[0].n));
/** Visitante: ou o banco nega o acesso à tabela (42501) ou o RLS devolve 0 linhas. Nunca dados. */
const anonCount = (table: string, where: string) =>
  count(null, table, where).catch((e) => {
    if (db.pgErrorCode(e) === "42501") return 0;
    throw e;
  });

describe("(a) visitante (anon): site aberto, lê como conta grátis", () => {
  it("não lê o texto completo, as mídias nem o catálogo de história paga: só a amostra", async () => {
    // Existe no catálogo (lançada), mas o corpo e os assets só saem pela amostra.
    expect(await anonCount("stories", `id = '${ids.paid}'`)).toBe(1);
    expect(await anonCount("story_catalog", `id = '${ids.paid}'`)).toBe(1);
    expect(await anonCount("story_contents", `story_id = '${ids.paid}'`)).toBe(0);
    expect(await anonCount("story_assets", `story_id = '${ids.paid}'`)).toBe(0);
    const r = await as(null, (tx) => data.readStoryTextFromDb(tx, ids.paid));
    expect(r?.mode).toBe("sample");
    if (r?.mode !== "sample") throw new Error("esperava amostra");
    expect(r.sample).toContain("Parágrafo 1.");
    expect(r.sample).not.toContain(MARKER);
    expect(r.ratio).toBeGreaterThan(0.2);
    expect(r.ratio).toBeLessThan(0.3);
    session.userId = null;
    const reading = await data.getStoryReading(ids.paid);
    expect(reading?.mode).toBe("sample");
    expect(reading?.mode === "sample" && reading.body).not.toContain(MARKER);
  });
  it("sempre grátis e grátis do mês na janela: inteiras, como para a conta grátis; fora da janela: amostra", async () => {
    for (const id of [ids.always, ids.monthly]) {
      const r = await as(null, (tx) => data.readStoryTextFromDb(tx, id));
      expect(r?.mode).toBe("full");
      if (r?.mode !== "full") throw new Error("esperava completo");
      expect(r.content.body).toContain(MARKER);
    }
    expect((await as(null, (tx) => data.readStoryTextFromDb(tx, ids.oldMonthly)))?.mode).toBe("sample");
    session.userId = null;
    expect((await data.getStoryReading(ids.always))?.mode).toBe("full");
  });
  it("não vê rascunho nem agendada", async () => {
    for (const id of [ids.draft, ids.future]) {
      expect(await as(null, (tx) => data.readStoryTextFromDb(tx, id))).toBeNull();
      expect(await anonCount("stories", `id = '${id}'`)).toBe(0);
      expect(await anonCount("story_catalog", `id = '${id}'`)).toBe(0);
      expect(await anonCount("story_contents", `story_id = '${id}'`)).toBe(0);
    }
    session.userId = null;
    expect(await data.getStoryBySlug(slug("rascunho"))).toBeNull();
    expect(await data.getStoryBySlug(slug("agendada"))).toBeNull();
    expect(await data.getStoryReading(ids.draft)).toBeNull();
  });
  it("getStoryBySlug: acesso de amostra com convite para entrar (gate login); sempre grátis sem convite", async () => {
    session.userId = null;
    const paid = await data.getStoryBySlug(slug("paga"));
    expect(paid?.access).toMatchObject({ level: "sample", reason: "free_plan", audio: false, gate: "login" });
    expect(paid?.sampleRatio).toBeGreaterThan(0.2);
    const always = await data.getStoryBySlug(slug("sempre"));
    expect(always?.access).toMatchObject({ level: "full", reason: "always_free", audio: true, gate: null });
    expect((await data.getStoryBySlug(slug("mes")))?.access).toMatchObject({ level: "full", reason: "free_month", gate: null });
  });
  it("nada pessoal: perfil, assinatura, biblioteca e progresso negados; Premium e viewer nulos", async () => {
    for (const t of ["profiles", "subscriptions", "library_entries", "reading_progress"]) {
      await expect(count(null, t)).rejects.toMatchObject({}); // 42501 (sem grant) ou erro do driver
      expect(await anonCount(t, "true")).toBe(0);
    }
    session.userId = null;
    expect(await data.getViewer()).toBeNull();
    expect(await data.getFollowedCharacters()).toEqual([]);
  });
  it("não escreve nada", async () => {
    await expect(as(null, (tx) => tx.execute(sql`update public.stories set title = 'x' where id = ${ids.paid}`))).rejects.toBeTruthy();
    await expect(as(null, (tx) => tx.execute(sql`insert into public.library_entries (user_id, story_id) values (${ids.free1}, ${ids.paid})`))).rejects.toBeTruthy();
    await expect(as(null, (tx) => tx.execute(sql`insert into public.reading_progress (user_id, story_id, position) values (${ids.free1}, ${ids.paid}, 0.5)`))).rejects.toBeTruthy();
    const { followStory, saveProgress } = await import("@/lib/actions/library");
    const { toggleFollowCharacter } = await import("@/lib/actions/characters");
    session.userId = null;
    expect(await followStory(ids.paid)).toEqual({ ok: false, error: "not_signed_in" });
    expect(await saveProgress({ storyId: ids.paid, position: 0.3 })).toEqual({ ok: false, error: "not_signed_in" });
    expect(await toggleFollowCharacter(ids.charBR)).toMatchObject({ following: false, error: "not_signed_in" });
  });
  it("roda como anon, sem uid", async () => {
    const r = await as(null, async (tx) => (await tx.execute(sql`select current_user as u, auth.uid() as uid`)).rows[0]);
    expect(r).toEqual({ u: "anon", uid: null });
  });
});

describe("(b) conta grátis", () => {
  it("lê só a amostra de história não liberada e nunca o texto completo", async () => {
    const r = await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.paid));
    expect(r?.mode).toBe("sample");
    if (r?.mode !== "sample") throw new Error("esperava amostra");
    expect(r.sample).toContain("Parágrafo 1.");
    expect(r.sample).not.toContain(MARKER);
    expect(r.sample.length).toBeLessThan(body.length / 2);
    expect(r.ratio).toBeGreaterThan(0.2);
    expect(r.ratio).toBeLessThan(0.3);
    // O texto completo e as mídias nem aparecem por consulta direta (RLS).
    expect(await count(ids.free1, "story_contents", `story_id = '${ids.paid}'`)).toBe(0);
    expect(await count(ids.free1, "story_assets", `story_id = '${ids.paid}'`)).toBe(0);
  });
  it("não vê rascunho nem agendada", async () => {
    expect(await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.draft))).toBeNull();
    expect(await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.future))).toBeNull();
  });
  it("getViewer: perfil, sem Premium", async () => {
    session.userId = ids.free1;
    const v = await data.getViewer();
    expect(v?.isAdult).toBe(true);
    expect(v?.hasPremium).toBe(false);
    expect(v?.subscription).toBeNull();
    expect(v?.profile.display_name).toBe("free1");
  });
  it("getStoryBySlug: amostra com sampleRatio; getLibrary usa story_sample_ratios", async () => {
    session.userId = ids.free1;
    const d = await data.getStoryBySlug(slug("paga"));
    expect(d?.access.level).toBe("sample");
    expect(d?.sampleRatio).toBeGreaterThan(0.2);
    expect(d?.tags.map((t) => t.slug)).toEqual([slug("rep"), slug("estilo")]); // representation antes de style
    expect(d?.cast.map((c) => c.slug)).toEqual([slug("br")]);
  });
});

describe("(c) Premium e sempre grátis leem o completo", () => {
  it("Premium", async () => {
    const r = await as(ids.premium, (tx) => data.readStoryTextFromDb(tx, ids.paid));
    expect(r?.mode).toBe("full");
    if (r?.mode !== "full") throw new Error();
    expect(r.content.body).toContain(MARKER);
    expect(r.assets).toHaveLength(1);
    session.userId = ids.premium;
    expect((await data.getViewer())?.hasPremium).toBe(true);
  });
  it("sempre grátis para conta grátis", async () => {
    const r = await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.always));
    expect(r?.mode).toBe("full");
    if (r?.mode !== "full") throw new Error();
    expect(r.content.body).toContain(MARKER);
  });
  it("Premium expirada volta às regras grátis", async () => {
    const r = await as(ids.expired, (tx) => data.readStoryTextFromDb(tx, ids.paid));
    expect(r?.mode).toBe("sample");
  });
});

describe("(d) grátis do mês só na janela", () => {
  it("janela aberta: completo; janela passada: amostra", async () => {
    const open = await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.monthly));
    expect(open?.mode).toBe("full");
    const old = await as(ids.free1, (tx) => data.readStoryTextFromDb(tx, ids.oldMonthly));
    expect(old?.mode).toBe("sample");
  });
  it("catálogo marca is_free_now e getCurrentFreeStory acha a vigente", async () => {
    session.userId = ids.free1;
    const cur = await data.getCurrentFreeStory();
    expect(cur?.id).toBe(ids.monthly);
    expect(cur?.access.level).toBe("full");
  });
});

describe("(e) isolamento entre pessoas", () => {
  it("biblioteca e progresso são privados", async () => {
    const { followStory, saveProgress, unfollowStory } = await import("@/lib/actions/library");
    session.userId = ids.free1;
    expect(await followStory(ids.paid)).toEqual({ ok: true });
    expect(await followStory(ids.paid)).toEqual({ ok: true }); // idempotente (23505)
    expect(await saveProgress({ storyId: ids.paid, position: 0.5, audioSeconds: 12.345 })).toEqual({ ok: true });
    expect(await saveProgress({ storyId: ids.paid, audioSeconds: 20 })).toEqual({ ok: true }); // não zera a leitura
    const p = await data.getProgress(ids.free1, ids.paid);
    expect(p).toMatchObject({ position: 0.5, audioSeconds: 20 });

    const lib1 = await data.getLibrary((await data.getViewer())!);
    expect(lib1.map((i) => i.story.id)).toContain(ids.paid);
    expect(lib1.find((i) => i.story.id === ids.paid)).toMatchObject({ saved: true, access: { level: "sample" } });
    expect(lib1.find((i) => i.story.id === ids.paid)?.sampleRatio).toBeGreaterThan(0.2);
    expect(lib1.find((i) => i.story.id === ids.paid)?.story.tags.length).toBe(2);

    session.userId = ids.free2;
    const v2 = (await data.getViewer())!;
    expect(await data.getLibrary(v2)).toEqual([]);
    expect(await data.getLibraryEntry(ids.free2, ids.paid)).toBe(false);
    expect(await data.getProgress(ids.free2, ids.paid)).toBeNull();
    // Mesmo pedindo a linha da outra por id, o RLS devolve nada.
    expect(await as(ids.free2, async (tx) => (await tx.execute(sql`select 1 from public.reading_progress where user_id = ${ids.free1}::uuid`)).rows.length)).toBe(0);
    // E não consegue escrever no nome dela.
    await expect(
      as(ids.free2, (tx) => tx.execute(sql`insert into public.reading_progress (user_id, story_id) values (${ids.free1}::uuid, ${ids.paid}::uuid)`)),
    ).rejects.toSatisfy((e) => db.pgErrorCode(e) === "42501");

    // Desfazer: free2 não apaga a da free1; free1 apaga a própria.
    expect(await unfollowStory(ids.paid)).toEqual({ ok: true });
    expect(await data.getLibraryEntry(ids.free1, ids.paid)).toBe(true);
    session.userId = ids.free1;
    expect(await unfollowStory(ids.paid)).toEqual({ ok: true });
    expect(await data.getLibraryEntry(ids.free1, ids.paid)).toBe(false);
  });
  it("progresso em história invisível é recusado; visitante não salva", async () => {
    const { saveProgress, followStory } = await import("@/lib/actions/library");
    session.userId = ids.free1;
    expect(await saveProgress({ storyId: ids.draft, position: 0.1 })).toEqual({ ok: false, error: "not_allowed" });
    expect(await followStory(ids.draft)).toEqual({ ok: false, error: "not_found" });
    session.orphaned = true;
    expect(await saveProgress({ storyId: ids.draft, position: 0.1 })).toEqual({ ok: false, error: "session_expired" });
    session.orphaned = false;
    session.userId = null;
    expect(await saveProgress({ storyId: ids.paid, position: 0.1 })).toEqual({ ok: false, error: "not_signed_in" });
  });
  it("seguir personagem alterna; nome de exibição; perfil de outra pessoa intocado", async () => {
    const { toggleFollowCharacter } = await import("@/lib/actions/characters");
    const { updateDisplayName } = await import("@/lib/actions/account");
    session.userId = ids.free1;
    expect(await toggleFollowCharacter(ids.charBR)).toEqual({ following: true });
    expect((await data.getFollowedCharacters()).map((c) => c.slug)).toEqual([slug("br")]);
    session.userId = ids.free2;
    expect(await data.getFollowedCharacters()).toEqual([]);
    session.userId = ids.free1;
    expect(await toggleFollowCharacter(ids.charBR)).toEqual({ following: false });
    expect(await toggleFollowCharacter(randomUUID())).toMatchObject({ following: false, error: "not_found" });

    const fd = new FormData();
    fd.set("display_name", "Nova Free");
    expect(await updateDisplayName({}, fd)).toEqual({ success: "name_updated" });
    expect((await data.getViewer())?.profile.display_name).toBe("Nova Free");
    session.userId = ids.free2;
    expect((await data.getViewer())?.profile.display_name).toBe("free2");
  });
});

describe("(f) withViewer não vaza role/claims entre chamadas (pool de 1 conexão)", () => {
  const probe = (tx: import("@/lib/db/client").Tx) =>
    tx.execute(sql`select current_user as u, auth.uid()::text as uid, current_setting('request.jwt.claims', true) as claims`).then((r) => r.rows[0] as { u: string; uid: string | null; claims: string });
  const probeLogin = (tx: import("@/lib/db/client").Tx) =>
    tx.execute(sql`select current_user as u, current_setting('request.jwt.claims', true) as claims`).then((r) => r.rows[0] as { u: string; claims: string });

  it("A -> B -> visitante, cada um com a própria identidade", async () => {
    const a = await as(ids.free1, probe);
    const b = await as(ids.premium, probe);
    const v = await as(null, probe);
    expect(a).toMatchObject({ u: "authenticated", uid: ids.free1 });
    expect(b).toMatchObject({ u: "authenticated", uid: ids.premium });
    expect(v.u).toBe("anon");
    expect(v.uid).toBeNull();
    expect(v.claims).not.toContain(ids.premium);
    expect(v.claims).not.toContain(ids.free1);
  });
  it("depois de erro/rollback, a próxima transação não herda nada", async () => {
    await expect(as(ids.free1, async () => { throw new Error("falha proposital"); })).rejects.toThrow("falha proposital");
    await expect(as(ids.free1, (tx) => tx.execute(sql`select 1/0`))).rejects.toBeTruthy();
    const v = await as(null, probe);
    expect(v.u).toBe("anon");
    expect(v.claims).not.toContain(ids.free1);
  });
  it("fora de withViewer a conexão volta a ser o login sem privilégios", async () => {
    // reset role dentro da transação mostra o login de sessão: app_authenticator, e sem claims do usuário anterior.
    await as(ids.premium, () => Promise.resolve());
    const r = await as(ids.free2, async (tx) => {
      await tx.execute(sql`reset role`);
      return probeLogin(tx);
    });
    expect(r.u).toBe("app_authenticator");
    expect(r.claims).toContain(ids.free2); // os claims são da transação corrente, que ainda não terminou
    // O login não lê conteúdo por conta própria (NOINHERIT): sem set role, nada.
    await expect(
      as(ids.free2, async (tx) => {
        await tx.execute(sql`reset role`);
        await tx.execute(sql`select * from public.stories limit 1`);
      }),
    ).rejects.toSatisfy((e) => db.pgErrorCode(e) === "42501");
  });
  it("app_authenticator não vira service_role", async () => {
    await expect(as(ids.free1, (tx) => tx.execute(sql`set local role service_role`))).rejects.toSatisfy((e) => db.pgErrorCode(e) === "42501");
  });
  it("claims forjados dentro da transação não passam de authenticated sem service_role", async () => {
    // Mesmo que o callback tente trocar claims, o papel continua authenticated e o RLS vale.
    const n = await as(ids.free2, async (tx) => {
      await tx.execute(sql`select set_config('request.jwt.claims', ${JSON.stringify({ sub: ids.free1, role: "service_role" })}, true)`);
      return Number((await tx.execute(sql`select count(*)::int as n from public.story_contents where story_id = ${ids.paid}::uuid`)).rows[0].n);
    });
    expect(n).toBe(0);
  });
});

describe("(g) injeção", () => {
  it("userId malicioso é recusado antes de tocar no banco e nada é executado", async () => {
    for (const evil of [`'; drop table public.stories; --`, `${ids.free1}'; delete from public.stories; --`, `x' || (select 1) || '`]) {
      await expect(db.withViewer(evil, async () => "não deveria rodar")).rejects.toThrow("userId inválido");
    }
    expect(await count(ids.premium, "stories", `id = '${ids.paid}'`)).toBe(1);
  });
  it("o userId vai como parâmetro: o valor chega intacto nos claims", async () => {
    const claims = await as(ids.free1, async (tx) => (await tx.execute(sql`select current_setting('request.jwt.claims', true)::jsonb as c`)).rows[0].c as { sub: string; role: string });
    expect(claims).toEqual({ sub: ids.free1, role: "authenticated" });
  });
  it("busca com curingas e aspas não quebra a consulta nem vira SQL", async () => {
    session.userId = ids.free1;
    const r = await data.getCatalog({ q: `'); drop table public.stories; --%_` });
    expect(Array.isArray(r)).toBe(true);
    expect(await count(ids.free1, "stories", `id = '${ids.paid}'`)).toBe(1);
  });
});

describe("(h) catálogo com tags, busca, origem e elenco", () => {
  const titles = async (f: Parameters<DataMod["getCatalog"]>[0]) => (await data.getCatalog(f)).map((s) => s.title);

  it("lista só lançadas, mais recentes primeiro, com tags e elenco", async () => {
    session.userId = ids.free1;
    const all = await data.getCatalog({ q: RUN });
    expect(all.map((s) => s.title)).toEqual([`Paga ${RUN}`, `Sempre ${RUN}`, `Mes ${RUN}`, `Antiga ${RUN}`]); // publish_at desc; sem agendada/rascunho
    const paid = all.find((s) => s.id === ids.paid)!;
    expect(paid.tags.map((t) => t.slug).sort()).toEqual([slug("estilo"), slug("rep")].sort());
    expect(paid.cast.map((c) => ({ slug: c.slug, role: (c as { role?: string }).role }))).toEqual([{ slug: slug("br"), role: "protagonist" }]);
    expect(paid.access.level).toBe("sample");
    expect(all.find((s) => s.id === ids.always)?.access.level).toBe("full");
  });
  it("busca por título e sinopse (ilike), sem diferenciar caixa", async () => {
    session.userId = ids.free1;
    expect(await titles({ q: `PAGA ${RUN}` })).toEqual([`Paga ${RUN}`]);
    expect(await titles({ q: `BRUMA${RUN}` })).toEqual([`Paga ${RUN}`]);
  });
  it("filtro de tags: E entre tipos, OU dentro do tipo", async () => {
    session.userId = ids.free1;
    expect(await titles({ q: RUN, tags: [slug("estilo")] })).toEqual([`Paga ${RUN}`]);
    expect(await titles({ q: RUN, tags: [slug("rep")] })).toEqual([`Paga ${RUN}`, `Sempre ${RUN}`]);
    expect(await titles({ q: RUN, tags: [slug("rep"), slug("estilo")] })).toEqual([`Paga ${RUN}`]);
    expect(await titles({ q: RUN, tags: ["nao-existe"] })).toHaveLength(4);
  });
  it("filtros de grátis, personagem e origem", async () => {
    session.userId = ids.free1;
    expect(await titles({ q: RUN, alwaysFree: true })).toEqual([`Sempre ${RUN}`]);
    expect(await titles({ q: RUN, freeNow: true })).toEqual([`Mes ${RUN}`]);
    expect(await titles({ character: slug("br") })).toEqual([`Paga ${RUN}`]);
    expect(await titles({ characters: [slug("br"), slug("us")] })).toEqual([`Paga ${RUN}`, `Sempre ${RUN}`]);
    expect(await titles({ origin: "br", q: RUN })).toEqual([`Paga ${RUN}`]);
    expect(await titles({ origin: "us", character: slug("br") })).toEqual([]);
  });
  it("personagens: origem (contém), protagonistas e página da personagem", async () => {
    session.userId = ids.free1;
    const br = await data.getCharacters({ origin: "br" });
    expect(br.map((c) => c.slug)).toContain(slug("br"));
    expect(br.map((c) => c.slug)).not.toContain(slug("us"));
    expect(br.find((c) => c.slug === slug("br"))).toMatchObject({ origins: ["BR"], published_stories: 1, kind: "individual" });
    expect((await data.getCharacters({ protagonistsOnly: true })).map((c) => c.slug)).toContain(slug("br"));
    expect((await data.getOrigins()).find((o) => o.code === "BR")?.count).toBeGreaterThan(0);
    const page = await data.getCharacterBySlug(slug("br"));
    expect(page?.stories.map((s) => s.id)).toEqual([ids.paid]);
    expect(page?.isFollowing).toBe(false);
  });
  it("visitante vê o catálogo lançado (com acesso de visitante) e as personagens publicadas, nunca rascunho/agendada", async () => {
    session.userId = null;
    const list = await data.getCatalog({ q: RUN });
    expect(list.map((s) => s.id).sort()).toEqual([ids.paid, ids.always, ids.monthly, ids.oldMonthly].sort());
    expect(list.find((s) => s.id === ids.paid)?.access).toMatchObject({ level: "sample", gate: "login" });
    expect(list.find((s) => s.id === ids.always)?.access).toMatchObject({ level: "full", gate: null });
    expect((await data.getCharacters()).map((c) => c.slug)).toContain(slug("br"));
    expect((await data.getCurrentFreeStory())?.id).toBe(ids.monthly);
    expect((await data.getCharacterBySlug(slug("br")))?.isFollowing).toBe(false);
  });
});

describe("(i) categorias e séries", () => {
  const sid = { s1: randomUUID(), s2: randomUUID(), s3: randomUUID(), draft: randomUUID(), future: randomUUID(), loose: randomUUID() };
  const cid = { a: randomUUID(), b: randomUUID(), hidden: randomUUID(), empty: randomUUID() };
  const serId = { pub: randomUUID(), draft: randomUUID() };
  const chr = { couple: randomUUID(), partner: randomUUID() };
  const cslug = (n: string) => slug(`cat-${n}`);
  const sslug = (n: string) => slug(`ser-${n}`);
  const names = async (f: Parameters<DataMod["getCatalog"]>[0]) => (await data.getCatalog(f)).map((s) => s.id);

  beforeAll(async () => {
    await db.withServiceDb(async (tx) => {
      await tx.execute(sql`insert into public.stories (id, slug, title, status, publish_at) values
        (${sid.s1}, ${slug("cs1")}, ${"Série parte A " + RUN}, 'published', now() - interval '5 days'),
        (${sid.s2}, ${slug("cs2")}, ${"Série parte B " + RUN}, 'published', now() - interval '3 days'),
        (${sid.s3}, ${slug("cs3")}, ${"Série parte C " + RUN}, 'published', now() - interval '1 day'),
        (${sid.draft}, ${slug("csd")}, ${"Série rascunho " + RUN}, 'draft', now() - interval '1 day'),
        (${sid.future}, ${slug("csf")}, ${"Série agendada " + RUN}, 'published', now() + interval '2 days'),
        (${sid.loose}, ${slug("csl")}, ${"Solta " + RUN}, 'published', now() - interval '2 days')`);
      await tx.execute(sql`insert into public.story_contents (story_id, body) select id, ${body} from public.stories where slug like ${`itest-${RUN}-cs%`}`);
      await tx.execute(sql`insert into public.categories (id, slug, name, description, published, sort_order) values
        (${cid.a}, ${cslug("a")}, 'Tema A', 'Descrição A', true, 10),
        (${cid.b}, ${cslug("b")}, 'Tema B', '', true, 20),
        (${cid.hidden}, ${cslug("oculta")}, 'Tema oculto', '', false, 30),
        (${cid.empty}, ${cslug("vazia")}, 'Tema sem histórias lançadas', '', true, 40)`);
      await tx.execute(sql`insert into public.story_categories (story_id, category_id) values
        (${sid.s1}, ${cid.a}), (${sid.s2}, ${cid.a}), (${sid.draft}, ${cid.a}), (${sid.future}, ${cid.a}),
        (${sid.s2}, ${cid.b}), (${sid.s3}, ${cid.b}), (${sid.s1}, ${cid.hidden}), (${sid.draft}, ${cid.empty})`);
      // Dono da série: um casal (a individual BR do arquivo faz parte dele).
      await tx.execute(sql`insert into public.characters (id, slug, name, kind, age, status) values (${chr.partner}, ${slug("parceira")}, 'Parceira', 'individual', 29, 'published')`);
      await tx.execute(sql`insert into public.characters (id, slug, name, kind, status) values (${chr.couple}, ${slug("casal")}, 'Casal da série', 'couple', 'published')`);
      await tx.execute(sql`insert into public.character_members (couple_id, member_id) values (${chr.couple}, ${ids.charBR}), (${chr.couple}, ${chr.partner})`);
      await tx.execute(sql`insert into public.story_characters (story_id, character_id, role) values (${sid.s1}, ${chr.couple}, 'protagonist')`);
      await tx.execute(sql`insert into public.series (id, slug, title, synopsis, character_id, published, sort_order) values
        (${serId.pub}, ${sslug("pub")}, 'Série de teste', 'Sinopse', ${chr.couple}, true, 1),
        (${serId.draft}, ${sslug("rasc")}, 'Série em rascunho', '', null, false, 2)`);
      await tx.execute(sql`insert into public.series_stories (story_id, series_id, position) values
        (${sid.s1}, ${serId.pub}, 1), (${sid.draft}, ${serId.pub}, 2), (${sid.s2}, ${serId.pub}, 3), (${sid.future}, ${serId.pub}, 4), (${sid.s3}, ${serId.pub}, 5),
        (${sid.loose}, ${serId.draft}, 1)`);
    });
  });

  afterAll(async () => {
    await db.withServiceDb(async (tx) => {
      await tx.execute(sql`delete from public.series where slug like ${`itest-${RUN}-%`}`);
      await tx.execute(sql`delete from public.categories where slug like ${`itest-${RUN}-%`}`);
      await tx.execute(sql`delete from public.characters where slug like ${`itest-${RUN}-%`}`);
    });
  });

  it("getCategories: só publicadas com história lançada, na ordem do admin, com a contagem", async () => {
    session.userId = ids.free1;
    const mine = (await data.getCategories()).filter((c) => c.slug.startsWith(`itest-${RUN}-`));
    expect(mine.map((c) => [c.slug, c.published_stories])).toEqual([
      [cslug("a"), 2], // s1 e s2 (rascunho e agendada não contam)
      [cslug("b"), 2],
    ]);
    expect(mine[0]).toMatchObject({ name: "Tema A", description: "Descrição A", cover_path: null });
  });

  it("getCategoryBySlug: histórias lançadas no formato do catálogo, com acesso; oculta/vazia = null", async () => {
    session.userId = ids.free1;
    const page = await data.getCategoryBySlug(cslug("a"));
    expect(page?.category).toMatchObject({ slug: cslug("a"), name: "Tema A", published: true, published_stories: 2 });
    expect(page?.stories.map((s) => s.id)).toEqual([sid.s2, sid.s1]); // publish_at desc; sem rascunho nem agendada
    expect(page?.stories[0]).toMatchObject({ tags: [], cast: [] });
    expect(page?.stories.every((s) => s.access.level === "sample")).toBe(true);
    expect(await data.getCategoryBySlug(cslug("oculta"))).toBeNull(); // não publicada
    expect(await data.getCategoryBySlug(cslug("vazia"))).toBeNull(); // só história em rascunho
    expect(await data.getCategoryBySlug("nao-existe")).toBeNull();
  });

  it("filtro categories: OU dentro do grupo, E com os demais filtros; categoria oculta/inexistente não vaza", async () => {
    session.userId = ids.free1;
    expect(await names({ categories: [cslug("a")] })).toEqual([sid.s2, sid.s1]);
    expect(new Set(await names({ categories: [cslug("a"), cslug("b")] }))).toEqual(new Set([sid.s1, sid.s2, sid.s3]));
    expect(await names({ categories: [cslug("a")], q: `parte A ${RUN}` })).toEqual([sid.s1]);
    // E com personagem: a individual BR herda as histórias do casal (só a s1 está ligada a ele)
    expect(await names({ categories: [cslug("a"), cslug("b")], character: slug("br") })).toEqual([sid.s1]);
    expect(await names({ categories: [cslug("b")], character: slug("br") })).toEqual([]);
    expect(await names({ categories: [cslug("oculta")] })).toEqual([]); // o RLS esconde a categoria não publicada
    expect(await names({ categories: ["nao-existe"] })).toEqual([]);
    expect(await names({ categories: [] , q: `Solta ${RUN}` })).toEqual([sid.loose]); // lista vazia = sem filtro
  });

  it("getSeriesBySlug: partes lançadas em ordem, numeradas só entre as lançadas; rascunho = null", async () => {
    session.userId = ids.free1;
    const page = await data.getSeriesBySlug(sslug("pub"));
    expect(page?.total).toBe(3);
    expect(page?.parts.map((p) => [p.part, p.story.id])).toEqual([[1, sid.s1], [2, sid.s2], [3, sid.s3]]);
    expect(page?.series).toMatchObject({ slug: sslug("pub"), title: "Série de teste", published: true, published_stories: 3 });
    expect(page?.series.owner?.slug).toBe(slug("casal"));
    expect(page?.parts[0].story.access.level).toBe("sample"); // o acesso continua por história
    expect(await data.getSeriesBySlug(sslug("rasc"))).toBeNull();
  });

  it("getSeriesForStory: Parte X de N, anterior e próxima só entre as lançadas", async () => {
    session.userId = ids.free1;
    const mid = await data.getSeriesForStory(sid.s2);
    expect(mid).toMatchObject({ part: 2, total: 3 });
    expect(mid?.series).toMatchObject({ slug: sslug("pub"), title: "Série de teste" });
    expect(mid?.previous).toMatchObject({ id: sid.s1, part: 1 }); // pula o rascunho que está entre as duas
    expect(mid?.next).toMatchObject({ id: sid.s3, part: 3 }); // pula a agendada
    const first = await data.getSeriesForStory(sid.s1);
    expect(first).toMatchObject({ part: 1, total: 3, previous: null });
    expect(first?.next).toMatchObject({ id: sid.s2, part: 2 });
    expect((await data.getSeriesForStory(sid.s3))?.next).toBeNull();
    expect(await data.getSeriesForStory(sid.loose)).toBeNull(); // a série dela não está publicada
    expect(await data.getSeriesForStory(randomUUID())).toBeNull();
    expect(await data.getSeriesForStory("nao-e-uuid")).toBeNull();
  });

  it("getSeriesByCharacter: dona direta e, na individual, a do casal de que faz parte", async () => {
    session.userId = ids.free1;
    expect((await data.getSeriesByCharacter(chr.couple)).map((x) => x.slug)).toEqual([sslug("pub")]);
    const viaMember = await data.getSeriesByCharacter(ids.charBR);
    expect(viaMember.map((x) => x.slug)).toEqual([sslug("pub")]);
    expect(viaMember[0]).toMatchObject({ title: "Série de teste", published_stories: 3 });
    expect(await data.getSeriesByCharacter(ids.charUS)).toEqual([]);
    expect(await data.getSeriesByCharacter("nao-e-uuid")).toEqual([]);
  });

  it("visitante vê só categoria/série publicada e só partes lançadas; depois, a série não some com uma história só", async () => {
    session.userId = null;
    expect((await data.getCategories()).map((c) => c.slug)).toContain(cslug("a"));
    expect((await data.getCategories()).map((c) => c.slug)).not.toContain(cslug("oculta"));
    expect((await data.getCategoryBySlug(cslug("a")))?.stories.every((s) => s.status === "published")).toBe(true);
    expect(await data.getCategoryBySlug(cslug("oculta"))).toBeNull();
    const serie = await data.getSeriesBySlug(sslug("pub"));
    expect(serie?.parts.map((p) => p.story.id)).toEqual([sid.s1, sid.s2, sid.s3]);
    expect(serie?.parts.every((p) => p.story.access.gate === "login" || p.story.access.level === "full")).toBe(true);
    expect((await data.getSeriesForStory(sid.s2))?.part).toBe(2);
    expect(await data.getSeriesBySlug(sslug("rasc"))).toBeNull();
    expect((await data.getSeriesByCharacter(chr.couple)).map((x) => x.slug)).toEqual([sslug("pub")]);
    // Despublicar duas das três lançadas: "Parte X de N" passa a contar só a que sobrou.
    await db.withServiceDb((tx) => tx.execute(sql`update public.stories set status = 'draft' where id in (${sid.s1}, ${sid.s3})`));
    session.userId = ids.free1;
    expect(await data.getSeriesForStory(sid.s2)).toMatchObject({ part: 1, total: 1, previous: null, next: null });
  });
});

describe("pagamento (applyBillingEvent)", () => {
  it("upsert por user_id: o segundo evento atualiza a mesma linha", async () => {
    const { applyBillingEvent } = await import("@/lib/billing");
    await applyBillingEvent({ userId: ids.premium, provider: "fake", providerRef: "r9", status: "canceled", currentPeriodEnd: new Date(Date.now() + 5 * 86400_000), cancelAtPeriodEnd: true });
    session.userId = ids.premium;
    const v = await data.getViewer();
    expect(v?.subscription).toMatchObject({ status: "canceled", provider_ref: "r9", cancel_at_period_end: true });
    expect(v?.hasPremium).toBe(true); // cancelada vale até o fim do período
    const n = await db.withServiceDb(async (tx) => Number((await tx.execute(sql`select count(*)::int as n from public.subscriptions where user_id = ${ids.premium}::uuid`)).rows[0].n));
    expect(n).toBe(1);
  });
  it("login de usuárias não escreve em subscriptions", async () => {
    await expect(
      as(ids.free1, (tx) => tx.execute(sql`insert into public.subscriptions (user_id, provider, status, current_period_end) values (${ids.free1}::uuid, 'fake', 'active', now() + interval '1 day')`)),
    ).rejects.toSatisfy((e) => db.pgErrorCode(e) === "42501");
  });
});
