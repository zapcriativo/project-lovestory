// Integração das ações de ESCRITA/ADMIN (Drizzle + RLS) contra o Postgres LOCAL (db:pg:reset aplicado).
// Rodar: pnpm test:integration. Fixtures com prefixo único por execução, removidas no fim.
// Venice: só a chave de mentira ("mock"); nada aqui chama a rede (as ações só criam a geração).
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
// Pool de 1 conexão: prova que nenhuma ação segura conexão enquanto pede outra (travaria).
process.env.DATABASE_POOL_MAX = "1";
process.env.VENICE_API_KEY = "mock"; // chave de mentira: as ações só criam jobs, não chamam a Venice
process.env.STORAGE_TEST_DRIVER = "memory"; // arquivos em memória (o MinIO real é coberto em storage.itest.ts e pipeline.itest.ts)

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

import { and, eq } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

type DbMod = typeof import("@/lib/db/client");
let db: DbMod;
let authPool: PgPool;
let admin: typeof import("@/lib/actions/admin");
let adminCharacters: typeof import("@/lib/actions/admin-characters");
let generation: typeof import("@/lib/actions/generation");
let listen: typeof import("@/lib/actions/listen");
let ambient: typeof import("@/lib/actions/ambient");
let voices: typeof import("@/lib/actions/voices");
let schema: typeof import("@/lib/db/schema");

const run = Date.now();
const RUN = String(run);
const slug = (n: string) => `itest-adm-${RUN}-${n}`;
const email = (n: string) => `itest-adm-${n}-${run}@entrelinhas.test`;
const ids = { admin: randomUUID(), reader: randomUUID(), reader2: randomUUID() };
let savedWindows: Record<string, unknown>[] = [];

const BODY = Array.from({ length: 12 }, (_, i) => `Parágrafo ${i + 1} da história de teste, com algumas palavras para contar.`).join("\n\n");

const fd = (fields: Record<string, string | string[] | undefined>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined) continue;
    for (const item of Array.isArray(v) ? v : [v]) f.append(k, item);
  }
  return f;
};
/** Chama a action e devolve a URL do redirect (as actions de criação terminam em redirect), ou null. */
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
const as = <T>(userId: string | null, fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withViewer(userId, fn);
const svc = <T>(fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withServiceDb(fn);

beforeAll(async () => {
  db = await import("@/lib/db/client");
  schema = await import("@/lib/db/schema");
  admin = await import("@/lib/actions/admin");
  adminCharacters = await import("@/lib/actions/admin-characters");
  generation = await import("@/lib/actions/generation");
  listen = await import("@/lib/actions/listen");
  ambient = await import("@/lib/actions/ambient");
  voices = await import("@/lib/actions/voices");
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });
  for (const [k, id] of [["admin", ids.admin], ["reader", ids.reader], ["reader2", ids.reader2]] as const) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email(k),
      JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: k }),
    ]);
  }
  await svc(async (tx) => {
    savedWindows = (await tx.execute(sql`select * from public.monthly_free_stories`)).rows as Record<string, unknown>[];
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`update public.profiles set role = 'admin' where id = ${ids.admin}`);
  });
});

afterAll(async () => {
  await svc(async (tx) => {
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`delete from public.generation_jobs where theme like ${`%itest-adm-${RUN}%`} or story_id in (select id from public.stories where slug like ${`itest-adm-${RUN}-%`} or title like ${`%itest-adm-${RUN}%`})`);
    await tx.execute(sql`delete from public.stories where slug like ${`itest-adm-${RUN}-%`} or title like ${`%itest-adm-${RUN}%`} or title = 'Gerando história…'`);
    await tx.execute(sql`delete from public.characters where slug like ${`itest-adm-${RUN}-%`}`);
    await tx.execute(sql`delete from public.tags where slug like ${`itest-adm-${RUN}-%`}`);
    for (const w of savedWindows) {
      await tx.execute(sql`insert into public.monthly_free_stories (id, story_id, starts_at, ends_at, created_by, created_at)
        values (${w.id}, ${w.story_id}, ${new Date(w.starts_at as string).toISOString()}, ${new Date(w.ends_at as string).toISOString()}, ${w.created_by ?? null}, ${new Date(w.created_at as string).toISOString()})`);
    }
  });
  await authPool.query("delete from users where email like $1", [`itest-adm-%-${run}@entrelinhas.test`]);
  await authPool.end();
  await db.closeDbPools();
});

async function newStory(opts: { title?: string; status?: "draft" | "published"; body?: string; always_free?: boolean } = {}) {
  const id = randomUUID();
  await svc(async (tx) => {
    await tx.insert(schema.stories).values({
      id,
      slug: slug(`s-${id.slice(0, 8)}`),
      title: opts.title ?? `Hist ${id.slice(0, 6)} itest-adm-${RUN}`,
      status: opts.status ?? "draft",
      publish_at: opts.status === "published" ? new Date(Date.now() - 86400_000).toISOString() : null,
      always_free: opts.always_free ?? false,
    });
    await tx.insert(schema.story_contents).values({ story_id: id, body: opts.body ?? BODY }).onConflictDoUpdate({ target: schema.story_contents.story_id, set: { body: opts.body ?? BODY } });
  });
  return id;
}

describe("(a) leitora comum é barrada nas ações de admin", () => {
  it("as ações exigem admin: redirecionam para /descobrir e nada é gravado", async () => {
    session.userId = ids.reader;
    const before = await svc(async (tx) => Number((await tx.execute(sql`select count(*)::int as n from public.tags where slug like ${`itest-adm-${RUN}-%`}`)).rows[0].n));
    expect(await redirectedTo(admin.createTag(null, fd({ name: "X", slug: slug("leitora-tag"), kind: "style" })))).toBe("/descobrir");
    expect(await redirectedTo(admin.saveStory(null, fd({ title: "Nova", slug: slug("leitora"), status: "draft" })))).toBe("/descobrir");
    expect(await redirectedTo(admin.setAlwaysFree(randomUUID(), true))).toBe("/descobrir");
    expect(await redirectedTo(admin.setFreeMonth({ storyId: randomUUID() }))).toBe("/descobrir");
    expect(await redirectedTo(generation.startGeneration(null, fd({ theme: "um tema de teste bem longo", minutes: "5", intensity: "leve" })))).toBe("/descobrir");
    expect(await redirectedTo(listen.generateListenImages(randomUUID()))).toBe("/descobrir");
    expect(await redirectedTo(ambient.generateSceneMusic(randomUUID()))).toBe("/descobrir");
    expect(await redirectedTo(voices.renarrateStory(randomUUID()))).toBe("/descobrir");
    const after = await svc(async (tx) => Number((await tx.execute(sql`select count(*)::int as n from public.tags where slug like ${`itest-adm-${RUN}-%`}`)).rows[0].n));
    expect(after).toBe(before);
  });

  it("mesmo sem passar pela action, o banco nega: insert 42501; update/delete não afetam linha; custo não soma", async () => {
    const story = await newStory({ status: "published" });
    const [job] = await svc((tx) =>
      tx.insert(schema.generation_jobs).values({ story_id: story, theme: `tema itest-adm-${RUN}`, created_by: ids.admin }).returning({ id: schema.generation_jobs.id }),
    );
    const code = async (fn: () => Promise<unknown>) => {
      try {
        await fn();
        return null;
      } catch (e) {
        return db.pgErrorCode(e) ?? "outro";
      }
    };
    for (const who of [ids.reader, null]) {
      expect(await code(() => as(who, (tx) => tx.insert(schema.stories).values({ slug: slug("hack"), title: "hack" })))).toBe("42501");
      expect(await code(() => as(who, (tx) => tx.insert(schema.tags).values({ slug: slug("hack"), name: "x", kind: "style" })))).toBe("42501");
      expect(await code(() => as(who, (tx) => tx.insert(schema.generation_jobs).values({ theme: "hack" })))).toBe("42501");
    }
    // Leitora enxerga a história publicada, mas não consegue alterá-la.
    const upd = await as(ids.reader, (tx) => tx.update(schema.stories).set({ always_free: true, title: "hackeada" }).where(eq(schema.stories.id, story)).returning({ id: schema.stories.id }));
    expect(upd).toHaveLength(0);
    const updText = await as(ids.reader, (tx) => tx.update(schema.story_contents).set({ body: "hack" }).where(eq(schema.story_contents.story_id, story)).returning({ id: schema.story_contents.story_id }));
    expect(updText).toHaveLength(0);
    const del = await as(ids.reader, (tx) => tx.delete(schema.stories).where(eq(schema.stories.id, story)).returning({ id: schema.stories.id }));
    expect(del).toHaveLength(0);
    // add_generation_cost com a sessão da leitora não toca a linha (RLS de admin).
    await as(ids.reader, (tx) => tx.execute(sql`select public.add_generation_cost(${job.id}::uuid, 9::numeric)`));
    const [row] = await svc((tx) => tx.select({ cost: schema.generation_jobs.cost_usd }).from(schema.generation_jobs).where(eq(schema.generation_jobs.id, job.id)));
    expect(Number(row.cost)).toBe(0);
    const [s] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, story)));
    expect(s.always_free).toBe(false);
    expect(s.title).not.toBe("hackeada");
    // A leitora nem enxerga as gerações (admin only).
    expect(await as(ids.reader, (tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, job.id)))).toHaveLength(0);
  });

  it("conta grátis nunca altera conteúdo: personagens, tags, janelas e elenco também ficam intactos", async () => {
    const story = await newStory({ status: "published" });
    const [c] = await svc((tx) =>
      tx.insert(schema.characters).values({ slug: slug("c-ro"), name: "Fixa", kind: "individual", age: 30, status: "published" }).returning({ id: schema.characters.id }),
    );
    const code = async (fn: () => Promise<unknown>) => {
      try {
        const r = await fn();
        return Array.isArray(r) ? `rows:${r.length}` : "ok";
      } catch (e) {
        return db.pgErrorCode(e) ?? "outro";
      }
    };
    expect(await code(() => as(ids.reader2, (tx) => tx.update(schema.characters).set({ name: "X" }).where(eq(schema.characters.id, c.id)).returning({ id: schema.characters.id })))).toBe("rows:0");
    expect(await code(() => as(ids.reader2, (tx) => tx.insert(schema.story_characters).values({ story_id: story, character_id: c.id })))).toBe("42501");
    expect(await code(() => as(ids.reader2, (tx) => tx.insert(schema.monthly_free_stories).values({ story_id: story, starts_at: new Date(Date.now() + 86400_000 * 400).toISOString(), ends_at: new Date(Date.now() + 86400_000 * 430).toISOString() })))).toBe("42501");
    expect(await code(() => as(ids.reader2, (tx) => tx.insert(schema.story_assets).values({ story_id: story, kind: "image", path: "x/y.webp" })))).toBe("42501");
    const [still] = await svc((tx) => tx.select({ name: schema.characters.name }).from(schema.characters).where(eq(schema.characters.id, c.id)));
    expect(still.name).toBe("Fixa");
  });
});

describe("(b) admin: história (criar, editar, texto, agendar, publicar)", () => {
  let storyId: string;
  it("cria a história (redireciona para /admin/historias/<id>), com tags e elenco", async () => {
    session.userId = ids.admin;
    const [tag] = await svc((tx) => tx.insert(schema.tags).values({ slug: slug("tag-a"), name: "Tag A", kind: "style", sort_order: 901 }).returning({ id: schema.tags.id }));
    const [tag2] = await svc((tx) => tx.insert(schema.tags).values({ slug: slug("tag-b"), name: "Tag B", kind: "style", sort_order: 902 }).returning({ id: schema.tags.id }));
    const [ch] = await svc((tx) => tx.insert(schema.characters).values({ slug: slug("ch-a"), name: "Ana", kind: "individual", age: 30, status: "published" }).returning({ id: schema.characters.id }));
    const url = await redirectedTo(
      admin.saveStory(null, fd({ title: `Minha história itest-adm-${RUN}`, slug: slug("hist"), status: "draft", tags: [tag.id, tag2.id], cast: [`${ch.id}:protagonist`], tagline: "  linha  " })),
    );
    expect(url).toMatch(/^\/admin\/historias\/[0-9a-f-]{36}$/);
    storyId = url!.split("/").pop()!;
    const [s] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(s).toMatchObject({ slug: slug("hist"), status: "draft", tagline: "linha", synopsis: "", featured: false });
    expect(await svc((tx) => tx.select().from(schema.story_tags).where(eq(schema.story_tags.story_id, storyId)))).toHaveLength(2);
    expect(await svc((tx) => tx.select().from(schema.story_characters).where(eq(schema.story_characters.story_id, storyId)))).toMatchObject([{ character_id: ch.id, role: "protagonist" }]);
    // Linha de texto criada vazia (ON CONFLICT DO NOTHING).
    expect(await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)))).toMatchObject([{ body: "" }]);
  });

  it("slug repetido: mensagem amigável (23505); editar mantém o texto (ON CONFLICT DO NOTHING é idempotente)", async () => {
    const r = await admin.saveStory(null, fd({ title: "Outra", slug: slug("hist"), status: "draft" }));
    expect(r).toEqual({ error: "Já existe uma história com esse slug." });
    const text = await admin.saveStoryText(null, fd({ story_id: storyId, body: BODY }));
    expect(text?.success).toMatch(/^Texto salvo · \d+ palavras · amostra grátis: \d+ palavras\.$/);
    const edit = await admin.saveStory(null, fd({ id: storyId, title: `Editada itest-adm-${RUN}`, slug: slug("hist"), status: "draft", tags: [], cast_edited: "1" }));
    expect(edit).toEqual({ success: "História salva." });
    const [s] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(s.title).toBe(`Editada itest-adm-${RUN}`);
    const contents = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
    expect(contents).toHaveLength(1);
    expect(contents[0].body).toBe(BODY); // editar não apagou o texto
    expect(contents[0].sample && contents[0].sample.length).toBeGreaterThan(0); // amostra (coluna gerada) calculada
    expect(await svc((tx) => tx.select().from(schema.story_tags).where(eq(schema.story_tags.story_id, storyId)))).toHaveLength(0);
    expect(await svc((tx) => tx.select().from(schema.story_characters).where(eq(schema.story_characters.story_id, storyId)))).toHaveLength(0); // cast_edited sem cast = limpar
  });

  it("agenda e publica: exige texto e data; data inválida; despublica", async () => {
    const empty = await newStory({ body: "" });
    expect(await admin.scheduleStory({ storyId: empty, publishAt: "2031-01-10T19:00", publish: true })).toEqual({ ok: false, error: "Para publicar, a história precisa de texto e de data de lançamento." });
    expect(await admin.scheduleStory({ storyId, publishAt: "lixo" })).toEqual({ ok: false, error: "Data de lançamento inválida." });
    expect(await admin.scheduleStory({ storyId: randomUUID(), publishAt: "2031-01-10T19:00" })).toEqual({ ok: false, error: "História não encontrada." });
    expect(await admin.scheduleStory({ storyId, publish: true })).toEqual({ ok: false, error: "Para publicar, a história precisa de texto e de data de lançamento." }); // sem data
    const ok = await admin.scheduleStory({ storyId, publishAt: "2031-01-10T19:00", publish: true });
    expect(ok).toEqual({ ok: true, publishAt: "2031-01-10T22:00:00.000Z" });
    const [s] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(s).toMatchObject({ status: "published", publish_at: "2031-01-10T22:00:00.000Z" });
    // Agendada para o futuro: a leitora não a vê; o admin vê.
    expect(await as(ids.reader, (tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)))).toHaveLength(0);
    expect(await as(ids.admin, (tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)))).toHaveLength(1);
    expect(await admin.scheduleStory({ storyId, publish: false })).toEqual({ ok: true, publishAt: null });
    const [d] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(d).toMatchObject({ status: "draft", publish_at: null });
  });

  it("publicar via saveStory também exige texto + data; com os dois, publica", async () => {
    const empty = await newStory({ body: "" });
    const [e] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, empty)));
    expect(await admin.saveStory(null, fd({ id: empty, title: e.title, slug: e.slug, status: "published", publish_at: "2031-01-10T19:00" }))).toEqual({ error: "Para publicar, a história precisa de texto e de data de lançamento." });
    expect((await admin.saveStoryText(null, fd({ story_id: empty, body: BODY })))?.success).toBeTruthy();
    expect(await admin.saveStory(null, fd({ id: empty, title: e.title, slug: e.slug, status: "published", publish_at: "2031-01-10T19:00" }))).toEqual({ success: "História salva." });
    // Publicada não pode ficar sem texto.
    expect(await admin.saveStoryText(null, fd({ story_id: empty, body: "   " }))).toEqual({ error: "Uma história publicada não pode ficar sem texto." });
    expect(await admin.saveStoryText(null, fd({ story_id: randomUUID(), body: "x" }))).toEqual({ error: "História não encontrada." });
  });

  it("sempre grátis: liga, desliga, erro para história inexistente", async () => {
    expect(await admin.setAlwaysFree(storyId, true)).toEqual({ ok: true, alwaysFree: true });
    expect((await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId))))[0].always_free).toBe(true);
    expect(await admin.setAlwaysFree(storyId, false)).toEqual({ ok: true, alwaysFree: false });
    expect(await admin.setAlwaysFree(randomUUID(), true)).toEqual({ ok: false, error: "História não encontrada." });
    expect(await admin.setAlwaysFree("não-uuid", true)).toEqual({ ok: false, error: "Dados inválidos." });
  });

  it("exclui a história (e remove a mídia do armazenamento)", async () => {
    const { storage: legacyStorage, memoryObjects: legacyMemoryObjects } = await import("@/lib/storage");
    const id = await newStory();
    await legacyStorage("story-media").upload(`${id}/a.webp`, Buffer.from("x"), { contentType: "image/webp" });
    await svc((tx) => tx.insert(schema.story_assets).values({ story_id: id, kind: "image", path: `${id}/a.webp` }));
    expect(legacyMemoryObjects().has(`story-media/${id}/a.webp`)).toBe(true);
    expect(await redirectedTo(admin.deleteStory(fd({ id })))).toBe("/admin");
    expect(await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, id)))).toHaveLength(0);
    expect(legacyMemoryObjects().has(`story-media/${id}/a.webp`)).toBe(false);
  });
});

describe("(c) admin: tags e personagens", () => {
  it("cria tag, recusa slug repetido (23505), apaga", async () => {
    session.userId = ids.admin;
    expect(await admin.createTag(null, fd({ name: "Tag Z", slug: slug("tz"), kind: "representation", sort_order: "950" }))).toEqual({ success: "Tag criada." });
    expect(await admin.createTag(null, fd({ name: "Tag Z2", slug: slug("tz"), kind: "style" }))).toEqual({ error: "Slug já existe." });
    expect(await admin.createTag(null, fd({ name: "", slug: "Slug Inválido", kind: "style" }))).toMatchObject({ error: expect.any(String) });
    const [t] = await svc((tx) => tx.select().from(schema.tags).where(eq(schema.tags.slug, slug("tz"))));
    expect(t).toMatchObject({ name: "Tag Z", kind: "representation", sort_order: 950 });
    await admin.deleteTag(fd({ id: t.id }));
    expect(await svc((tx) => tx.select().from(schema.tags).where(eq(schema.tags.slug, slug("tz"))))).toHaveLength(0);
  });

  it("personagem: validações, criação (redirect), slug repetido, casal com 2 membros, mudança de tipo bloqueada (23514)", async () => {
    const base = { bio: "b", personality: "p", visual: "v", status: "draft", sort_order: "0" };
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, name: "Menor", slug: slug("menor"), kind: "individual", age: "17" }))).toEqual({ error: "Idade obrigatória e de 18 anos ou mais." });
    const u1 = await redirectedTo(adminCharacters.saveCharacter(null, fd({ ...base, name: "Bia", slug: slug("bia"), kind: "individual", age: "28", origin_country: "br" })));
    const u2 = await redirectedTo(adminCharacters.saveCharacter(null, fd({ ...base, name: "Caio", slug: slug("caio"), kind: "individual", age: "31" })));
    expect(u1).toMatch(/^\/admin\/personagens\//);
    const [bia, caio] = [u1!.split("/").pop()!, u2!.split("/").pop()!];
    const [b] = await svc((tx) => tx.select().from(schema.characters).where(eq(schema.characters.id, bia)));
    expect(b).toMatchObject({ name: "Bia", age: 28, origin_country: "BR", status: "draft" });
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, name: "Bia2", slug: slug("bia"), kind: "individual", age: "28" }))).toEqual({ error: "Já existe uma personagem com esse slug." });

    expect(await adminCharacters.saveCharacter(null, fd({ ...base, name: "Casal", slug: slug("casal"), kind: "couple", member_ids: [bia] }))).toEqual({ error: "Escolha exatamente 2 personagens individuais para formar o casal." });
    const uc = await redirectedTo(adminCharacters.saveCharacter(null, fd({ ...base, name: "Bia e Caio", slug: slug("casal"), kind: "couple", member_ids: [bia, caio] })));
    const couple = uc!.split("/").pop()!;
    expect(await svc((tx) => tx.select().from(schema.character_members).where(eq(schema.character_members.couple_id, couple)))).toHaveLength(2);
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, id: couple, name: "Bia e Caio", slug: slug("casal"), kind: "couple", member_ids: [couple, caio] }))).toEqual({ error: "Um casal não pode ser membro de si mesmo." });
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, id: couple, name: "Bia e Caio", slug: slug("casal"), kind: "couple", member_ids: [caio, "00000000-0000-4000-8000-000000000001"] }))).toEqual({ error: "Casal só aceita personagens individuais." });
    // Editar o casal re-vincula os membros (sem duplicar).
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, id: couple, name: "Casal editado", slug: slug("casal"), kind: "couple", member_ids: [bia, caio] }))).toEqual({ success: "Personagem salva." });
    expect(await svc((tx) => tx.select().from(schema.character_members).where(eq(schema.character_members.couple_id, couple)))).toHaveLength(2);
    // Trocar o tipo de quem já tem vínculos de casal: o trigger do banco recusa (23514, "vínculos").
    expect(await adminCharacters.saveCharacter(null, fd({ ...base, id: bia, name: "Bia", slug: slug("bia"), kind: "couple", member_ids: [caio, bia] }))).toMatchObject({ error: expect.stringMatching(/vínculos|casal|membro/i) });
    // Foto: sem armazenamento real, usa o em memória; registra caminho e alt.
    const png = new File([new Uint8Array([1, 2, 3])], "a.png", { type: "image/png" });
    expect(await adminCharacters.uploadCharacterAvatar(null, fd({ character_id: bia, file: png as unknown as string }))).toEqual({ success: "Foto atualizada." });
    const [after] = await svc((tx) => tx.select().from(schema.characters).where(eq(schema.characters.id, bia)));
    expect(after.avatar_path).toMatch(new RegExp(`^${bia}/\\d+\\.png$`));
    expect(after.avatar_alt).toBe("Foto de perfil de Bia");
    await redirectedTo(adminCharacters.deleteCharacter(fd({ id: couple })));
    expect(await svc((tx) => tx.select().from(schema.characters).where(eq(schema.characters.id, couple)))).toHaveLength(0);
  });
});

describe("(d) grátis do mês", () => {
  it("cria janela futura; janela que cruza outra devolve o erro amigável (23P01); desmarca (apaga futura)", async () => {
    session.userId = ids.admin;
    const s1 = await newStory({ title: `Primeira grátis itest-adm-${RUN}`, status: "published" });
    const s2 = await newStory({ status: "published" });
    const draft = await newStory({ status: "draft" });
    expect(await admin.setFreeMonth({ storyId: draft, startsAt: "2032-03-01T00:00", endsAt: "2032-04-01T00:00" })).toEqual({ ok: false, error: "Publique a história antes de marcá-la como grátis do mês." });
    expect(await admin.setFreeMonth({ storyId: randomUUID(), startsAt: "2032-03-01T00:00", endsAt: "2032-04-01T00:00" })).toEqual({ ok: false, error: "História não encontrada." });
    expect(await admin.setFreeMonth({ storyId: s1, startsAt: "2032-04-01T00:00", endsAt: "2032-03-01T00:00" })).toEqual({ ok: false, error: "O fim precisa ser depois do início." });
    const first = await admin.setFreeMonth({ storyId: s1, startsAt: "2032-03-01T00:00", endsAt: "2032-04-01T00:00" });
    expect(first).toMatchObject({ ok: true, window: { startsAt: "2032-03-01T03:00:00.000Z", endsAt: "2032-04-01T03:00:00.000Z" } });

    const clash = await admin.setFreeMonth({ storyId: s2, startsAt: "2032-03-15T00:00", endsAt: "2032-04-15T00:00" });
    expect(clash.ok).toBe(false);
    if (!clash.ok) {
      expect(clash.error).toContain("Primeira grátis");
      expect(clash.error).toContain("já está agendada como grátis do mês");
    }
    // Janela seguinte, sem cruzar, é aceita.
    expect(await admin.setFreeMonth({ storyId: s2, startsAt: "2032-04-01T00:00", endsAt: "2032-05-01T00:00" })).toMatchObject({ ok: true });

    const id = (first as { window: { id: string } }).window.id;
    expect(await admin.unsetFreeMonth(id)).toEqual({ ok: true, action: "deleted" });
    expect(await admin.unsetFreeMonth(id)).toEqual({ ok: false, error: "Janela não encontrada." });
    expect(await admin.unsetFreeMonth("x")).toEqual({ ok: false, error: "Janela inválida." });
  });

  it("janela vigente termina agora (o histórico fica); a leitora vê a história inteira só durante a janela", async () => {
    const s = await newStory({ status: "published" });
    const [w] = await svc((tx) =>
      tx.insert(schema.monthly_free_stories).values({ story_id: s, starts_at: new Date(Date.now() - 3600_000).toISOString(), ends_at: new Date(Date.now() + 5 * 86400_000).toISOString() }).returning({ id: schema.monthly_free_stories.id }),
    );
    const { readStoryTextFromDb } = await import("@/lib/data");
    const full = await as(ids.reader, (tx) => readStoryTextFromDb(tx, s));
    expect(full).toMatchObject({ mode: "full", content: { body: BODY } });
    expect(await admin.unsetFreeMonth(w.id)).toEqual({ ok: true, action: "ended" });
    // O fim é o `now()` do banco (relógio que o RLS usa), não o do host: comparar no banco evita falso erro por diferença de relógio.
    const ended = await svc((tx) => tx.execute(sql`select (ends_at <= now()) as ok from public.monthly_free_stories where id = ${w.id}`));
    expect((ended.rows[0] as { ok: boolean }).ok).toBe(true);
    const sample = await as(ids.reader, (tx) => readStoryTextFromDb(tx, s));
    expect(sample?.mode).toBe("sample"); // voltou à amostra
    expect(sample).not.toHaveProperty("content");
    expect(await admin.unsetFreeMonth(w.id)).toEqual({ ok: false, error: "Essa janela já terminou." });
  });
});

describe("(e) geração: job, passos, custo, ações 'só X'", () => {
  it("startGeneration cria história-rascunho + job + passos na ordem, com settings; valida elenco/tags", async () => {
    session.userId = ids.admin;
    const [ch] = await svc((tx) => tx.insert(schema.characters).values({ slug: slug("g-ch"), name: "Gê", kind: "individual", age: 30, status: "published" }).returning({ id: schema.characters.id }));
    const [tag] = await svc((tx) => tx.insert(schema.tags).values({ slug: slug("g-tag"), name: "G Tag", kind: "style", sort_order: 960 }).returning({ id: schema.tags.id }));
    const form = { theme: `tema de teste itest-adm-${RUN} longo`, minutes: "5", intensity: "media", images: "on", narration: "on", ambient: "on" };
    expect(await generation.startGeneration(null, fd({ ...form, cast_ids: [randomUUID()] }))).toEqual({ error: "Alguma personagem do elenco não existe mais." });
    expect(await generation.startGeneration(null, fd({ ...form, tag_slugs: ["nao-existe-xyz"] }))).toEqual({ error: "Alguma tag escolhida não existe." });
    expect(await generation.startGeneration(null, fd({ ...form, minutes: "1" }))).toMatchObject({ error: expect.stringContaining("Duração mínima") });

    const url = await redirectedTo(generation.startGeneration(null, fd({ ...form, cast_ids: [ch.id], tag_slugs: [slug("g-tag")] })));
    expect(url).toMatch(/^\/admin\/gerar\/[0-9a-f-]{36}$/);
    const jobId = url!.split("/").pop()!;
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    expect(job).toMatchObject({ created_by: ids.admin, status: "running", cost_usd: "0.0000" });
    expect(job.settings).toMatchObject({ intensity: "media", images: true, narration: true, ambient: true, castIds: [ch.id], tagSlugs: [slug("g-tag")] });
    const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, job.story_id!)));
    expect(story).toMatchObject({ status: "draft", title: "Gerando história…" });
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, jobId)).orderBy(schema.generation_steps.position));
    const kinds = steps.map((s) => s.kind);
    expect(kinds[0]).toBe("bible");
    expect(kinds).toEqual(expect.arrayContaining(["avatars", "cover", "part_text", "scene_image", "intimate_scene", "intimate_image", "listen_images", "narration", "ambient_plan", "ambient", "music"]));
    expect(kinds.indexOf("listen_images")).toBeLessThan(kinds.indexOf("narration"));
    expect(kinds.indexOf("narration")).toBeLessThan(kinds.indexOf("ambient_plan"));
    expect(kinds.indexOf("ambient_plan")).toBe(kinds.indexOf("ambient") - 1); // análise do ambiente logo antes das faixas
    expect(steps.map((s) => s.position)).toEqual(steps.map((_, i) => i));
    expect(steps.every((s) => s.status === "pending")).toBe(true);
    void tag;
  });

  it("add_generation_cost soma atômica (admin); ignora zero/negativo", async () => {
    const story = await newStory();
    const [job] = await svc((tx) => tx.insert(schema.generation_jobs).values({ story_id: story, theme: `custo itest-adm-${RUN}` }).returning({ id: schema.generation_jobs.id }));
    const add = (usd: number) => as(ids.admin, (tx) => tx.execute(sql`select public.add_generation_cost(${job.id}::uuid, ${usd}::numeric)`));
    await add(0.25);
    await add(0.5);
    await add(-3);
    await add(0);
    const [row] = await svc((tx) => tx.select({ c: schema.generation_jobs.cost_usd }).from(schema.generation_jobs).where(eq(schema.generation_jobs.id, job.id)));
    expect(Number(row.c)).toBeCloseTo(0.75, 4);
  });

  it("retry / skip / cancel mexem só nos passos certos", async () => {
    const story = await newStory();
    const [job] = await svc((tx) => tx.insert(schema.generation_jobs).values({ story_id: story, theme: `controle itest-adm-${RUN}`, status: "failed", error: "x" }).returning({ id: schema.generation_jobs.id }));
    await svc((tx) =>
      tx.insert(schema.generation_steps).values([
        { job_id: job.id, position: 0, kind: "bible", status: "done" },
        { job_id: job.id, position: 1, kind: "ambient", status: "failed", error: "boom", external_id: "q1" },
        { job_id: job.id, position: 2, kind: "music", status: "pending" },
      ]),
    );
    const read = () => svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, job.id)).orderBy(schema.generation_steps.position));
    await generation.skipFailedStep(fd({ job_id: job.id }));
    expect((await read()).map((s) => s.status)).toEqual(["done", "skipped", "pending"]);
    expect((await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, job.id))))[0].status).toBe("running");
    await svc((tx) => tx.update(schema.generation_steps).set({ status: "failed", error: "boom" }).where(and(eq(schema.generation_steps.job_id, job.id), eq(schema.generation_steps.kind, "ambient"))));
    await generation.retryGeneration(fd({ job_id: job.id }));
    expect((await read()).map((s) => [s.status, s.error, s.external_id])).toEqual([["done", null, null], ["pending", null, null], ["pending", null, null]]);
    await generation.cancelGeneration(fd({ job_id: job.id }));
    expect((await read()).map((s) => s.status)).toEqual(["done", "skipped", "skipped"]);
    expect((await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, job.id))))[0].status).toBe("canceled");
    // Bíblia que falhou não pode ser pulada.
    const [job2] = await svc((tx) => tx.insert(schema.generation_jobs).values({ story_id: story, theme: `bib itest-adm-${RUN}`, status: "failed" }).returning({ id: schema.generation_jobs.id }));
    await svc((tx) => tx.insert(schema.generation_steps).values({ job_id: job2.id, position: 0, kind: "bible", status: "failed" }));
    await generation.skipFailedStep(fd({ job_id: job2.id }));
    expect((await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, job2.id))))[0].status).toBe("failed");
  });

  it("ações 'só X': imagens do modo ouvir, ambiente, música da cena e renarrar criam o job com os settings certos (e reaproveitam o que está em andamento)", async () => {
    const long = Array.from({ length: 80 }, (_, i) => `Parágrafo ${i + 1}. ${"palavra ".repeat(60)}`).join("\n\n");
    const story = await newStory({ status: "published", body: long });
    await svc((tx) => tx.update(schema.stories).set({ narration_path: `${story}/n.mp3`, narration_seconds: 600 }).where(eq(schema.stories.id, story)));
    await svc((tx) => tx.insert(schema.generation_jobs).values({ story_id: story, theme: `orig itest-adm-${RUN}`, status: "done", bible: { title: "t", characters: [], setting: "praia" }, settings: { intensity: "intensa", textModel: "qwen" } }));

    // Modo ouvir
    const est = await listen.estimateListenImages(story);
    expect(est).toMatchObject({ ok: true, runningJobId: null });
    expect(est.ok && est.count).toBeGreaterThan(0);
    const li = await listen.generateListenImages(story);
    expect(li.ok).toBe(true);
    const liJob = li.ok ? li.jobId : "";
    const [j1] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, liJob)));
    expect(j1).toMatchObject({ story_id: story, created_by: ids.admin, status: "running" });
    expect(j1.settings).toMatchObject({ listenImagesOnly: true, images: true, narration: false, ambient: false, intensity: "intensa" });
    expect(j1.bible).toMatchObject({ setting: "praia" });
    expect((await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, liJob)))).map((s) => s.kind)).toEqual(["listen_images"]);
    // Sem listen_plan e com narração gravada: grava a estimativa agora.
    const [content] = await svc((tx) => tx.select({ p: schema.story_contents.listen_plan }).from(schema.story_contents).where(eq(schema.story_contents.story_id, story)));
    expect(content.p).toMatchObject({ estimated: true, images: [] });
    expect(await listen.generateListenImages(story)).toMatchObject({ ok: true, jobId: liJob }); // mesmo job, sem duplicar
    expect(await listen.estimateListenImages(story)).toMatchObject({ ok: true, runningJobId: liJob });

    // Ambiente
    const am = await ambient.generateAmbient(story);
    expect(am.ok).toBe(true);
    const amJob = am.ok ? am.jobId : "";
    const [j2] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, amJob)));
    expect(j2.settings).toMatchObject({ ambientOnly: true, ambient: true, images: false, narration: false });
    expect(String((j2.settings as { ambientPrompt?: string }).ambientPrompt).length).toBeGreaterThan(5);
    // Ambiente por trecho: análise do texto e depois as faixas.
    const amSteps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, amJob)).orderBy(schema.generation_steps.position));
    expect(amSteps.map((x) => [x.position, x.kind])).toEqual([[0, "ambient_plan"], [1, "ambient"]]);
    expect(am.ok && am.maxSegments).toBe(5);
    expect((await ambient.generateAmbient(story))).toMatchObject({ ok: true, jobId: amJob });

    // Música da cena: sem análise, usa a bíblia da geração e cria intimate_scene antes de music.
    const mu = await ambient.generateSceneMusic(story);
    expect(mu).toMatchObject({ ok: true, analysis: true });
    const muJob = mu.ok ? mu.jobId : "";
    const [j3] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, muJob)));
    // A geração mais recente é "só ambiente": a intensidade vem da tag (aqui sem tag: média), não do job anterior.
    expect(j3.settings).toMatchObject({ musicOnly: true, ambient: true, intensity: "media" });
    expect((await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, muJob)).orderBy(schema.generation_steps.position))).map((s) => s.kind)).toEqual(["intimate_scene", "music"]);
    expect(await ambient.generateSceneMusic(story)).toMatchObject({ ok: true, jobId: muJob });

    // Renarrar: só narração, narrationOnly.
    const re = await voices.renarrateStory(story);
    expect(re.ok).toBe(true);
    const reJob = re.ok ? re.jobId : "";
    const [j4] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, reJob)));
    expect(j4.settings).toMatchObject({ narrationOnly: true, narration: true, images: false });
    expect((await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, reJob)))).map((s) => s.kind)).toEqual(["narration"]);

    // Histórias sem texto / inexistentes
    expect(await listen.generateListenImages(randomUUID())).toEqual({ ok: false, error: "História não encontrada." });
    const emptyStory = await newStory({ body: "" });
    expect(await listen.generateListenImages(emptyStory)).toEqual({ ok: false, error: "A história ainda não tem texto." });
    expect(await voices.renarrateStory(emptyStory)).toEqual({ ok: false, error: "A história ainda não tem texto para narrar." });
    // Nada disso alterou o texto nem o status da história.
    const [after] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, story)));
    expect(after.status).toBe("published");
  });

  it("vozes: sugere e grava as que faltam (ensureStoryVoices) e salva escolhas do admin", async () => {
    const prev = process.env.VENICE_TTS_MODEL;
    process.env.VENICE_TTS_MODEL = "tts-xai-v1";
    try {
      const story = await newStory({ status: "published" });
      const [a] = await svc((tx) => tx.insert(schema.characters).values({ slug: slug("v-a"), name: "Vera", kind: "individual", age: 30, status: "published", personality: "calma", visual: "mulher de cabelo escuro" }).returning({ id: schema.characters.id }));
      await svc((tx) => tx.insert(schema.story_characters).values({ story_id: story, character_id: a.id, role: "protagonist" }));
      const got = await voices.getStoryVoices(story);
      expect(got.ok && got.multiVoice).toBe(true);
      const voice = got.ok ? got.voices?.members[0]?.voice : undefined;
      expect(voice).toBeTruthy();
      const [c] = await svc((tx) => tx.select({ v: schema.characters.voice }).from(schema.characters).where(eq(schema.characters.id, a.id)));
      expect(c.v).toBe(voice); // sugestão gravada
      const options = got.ok ? got.options : [];
      const pick = options.find((o) => o.id !== voice)!.id;
      expect(await voices.saveStoryVoices({ storyId: story, narrator: pick, characters: { [a.id]: pick } })).toEqual({ ok: true });
      const [s] = await svc((tx) => tx.select({ n: schema.stories.narrator_voice }).from(schema.stories).where(eq(schema.stories.id, story)));
      expect(s.n).toBe(pick);
      expect((await svc((tx) => tx.select({ v: schema.characters.voice }).from(schema.characters).where(eq(schema.characters.id, a.id))))[0].v).toBe(pick);
      expect(await voices.saveStoryVoices({ storyId: story, narrator: "voz-inexistente" })).toMatchObject({ ok: false });
    } finally {
      if (prev === undefined) delete process.env.VENICE_TTS_MODEL;
      else process.env.VENICE_TTS_MODEL = prev;
    }
  });
});

describe("(f) mídia: upload/remoção de assets e capa (armazenamento em memória)", () => {
  it("upload de imagem registra o asset e devolve o marcador; ambiente substitui; narração troca; capa troca; erros", async () => {
    const { memoryObjects: legacyMemoryObjects } = await import("@/lib/storage");
    session.userId = ids.admin;
    const story = await newStory();
    const img = new File([new Uint8Array([1, 2, 3])], "a.webp", { type: "image/webp" });
    const r = await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "image", caption: "legenda", file: img as unknown as string }));
    expect(r?.success).toMatch(/^Enviado\. Cole no texto: \{\{asset:[0-9a-f-]{36}\}\}$/);
    const [asset] = await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, story)));
    expect(asset).toMatchObject({ kind: "image", caption: "legenda" });
    expect(legacyMemoryObjects().has(`story-media/${asset.path}`)).toBe(true);
    expect(await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "image", file: new File([new Uint8Array([1])], "a.gif", { type: "image/gif" }) as unknown as string }))).toEqual({ error: "Formato não aceito (image/gif)." });
    expect(await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "image" }))).toEqual({ error: "Escolha um arquivo." });

    const mp3 = () => new File([new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0, 0, 0, 0])], "a.mp3", { type: "audio/mpeg" });
    await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "ambient", file: mp3() as unknown as string }));
    const first = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, story), eq(schema.story_assets.kind, "ambient"))));
    expect(first).toHaveLength(1);
    await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "ambient", file: mp3() as unknown as string }));
    const second = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, story), eq(schema.story_assets.kind, "ambient"))));
    expect(second).toHaveLength(1);
    expect(second[0].id).not.toBe(first[0].id);
    expect(legacyMemoryObjects().has(`story-media/${first[0].path}`)).toBe(false); // antigo apagado

    // Ambiente por trecho (plano + faixas ambient_scene) sai junto quando o admin sobe um ambiente manual: não mistura.
    const scenePath = `${story}/ambiente-1-itest.mp3`;
    await svc(async (tx) => {
      const [track] = await tx.insert(schema.story_assets).values({ story_id: story, kind: "ambient_scene", path: scenePath }).returning({ id: schema.story_assets.id });
      await tx.insert(schema.story_contents).values({ story_id: story, body: "x" }).onConflictDoNothing({ target: schema.story_contents.story_id });
      await tx.update(schema.story_contents).set({ ambient_plan: { segments: [{ startParagraph: 0, endParagraph: 0, startAnchor: "x", label: "Bar", prompt: "p", assetId: track.id }] } }).where(eq(schema.story_contents.story_id, story));
    });
    await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "ambient", file: mp3() as unknown as string }));
    expect(await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, story), eq(schema.story_assets.kind, "ambient_scene"))))).toHaveLength(0);
    expect((await svc((tx) => tx.select({ p: schema.story_contents.ambient_plan }).from(schema.story_contents).where(eq(schema.story_contents.story_id, story))))[0].p).toBeNull();
    expect(await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, story), eq(schema.story_assets.kind, "ambient"))))).toHaveLength(1);

    expect(await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "narration", file: mp3() as unknown as string }))).toEqual({ success: "Narração enviada." });
    const [st] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, story)));
    expect(st.narration_path).toMatch(new RegExp(`^${story}/`));
    await admin.removeNarration(fd({ story_id: story }));
    expect((await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, story))))[0].narration_path).toBeNull();
    expect(legacyMemoryObjects().has(`story-media/${st.narration_path}`)).toBe(false);

    await admin.deleteStoryAsset(fd({ asset_id: asset.id }));
    expect(await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.id, asset.id)))).toHaveLength(0);
    expect(legacyMemoryObjects().has(`story-media/${asset.path}`)).toBe(false);

    expect(await admin.uploadCover(null, fd({ story_id: story, file: img as unknown as string }))).toEqual({ success: "Capa atualizada." });
    const [c1] = await svc((tx) => tx.select({ p: schema.stories.cover_path }).from(schema.stories).where(eq(schema.stories.id, story)));
    expect(legacyMemoryObjects().has(`covers/${c1.p}`)).toBe(true);
  });

  it("sem armazenamento configurado: o upload falha e NADA é registrado no banco", async () => {
    const prev = process.env.STORAGE_TEST_DRIVER;
    process.env.STORAGE_TEST_DRIVER = ""; // sem driver de teste e sem S3_ENDPOINT: "Armazenamento não configurado"
    const prevEndpoint = process.env.S3_ENDPOINT;
    delete process.env.S3_ENDPOINT;
    const { resetStorageClient } = await import("@/lib/storage");
    resetStorageClient();
    try {
      const story = await newStory();
      const img = new File([new Uint8Array([1])], "a.webp", { type: "image/webp" });
      expect(await admin.uploadStoryAsset(null, fd({ story_id: story, purpose: "image", file: img as unknown as string }))).toEqual({ error: "Falha no upload." });
      expect(await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, story)))).toHaveLength(0);
      expect(await admin.uploadCover(null, fd({ story_id: story, file: img as unknown as string }))).toEqual({ error: "Falha ao salvar a capa." });
      expect((await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, story))))[0].cover_path).toBeNull();
    } finally {
      process.env.STORAGE_TEST_DRIVER = prev;
      if (prevEndpoint) process.env.S3_ENDPOINT = prevEndpoint;
    }
  });
});
