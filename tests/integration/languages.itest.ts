// Integração de IDIOMAS (Drizzle + RLS) contra o Postgres LOCAL (db:pg:reset aplicado).
// Rodar: pnpm test:integration. Fixtures com prefixo único por execução, removidas no fim.
// Cobre: catálogo/busca/categoria/série/personagem por idioma (visitante, grátis, Premium), leitor com amostra por idioma,
// narração por idioma, progresso por idioma da narração e as actions de idioma (leitora e admin).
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
process.env.STORAGE_TEST_DRIVER = "memory"; // narração em memória; o S3 de verdade é coberto em storage.itest.ts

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
const cookieJar = vi.hoisted(() => ({ set: [] as { name: string; value: string; opts: Record<string, unknown> }[] }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    set: (name: string, value: string, opts: Record<string, unknown>) => cookieJar.set.push({ name, value, opts }),
    get: () => undefined,
  }),
}));

import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

type DbMod = typeof import("@/lib/db/client");
type DataMod = typeof import("@/lib/data");
let db: DbMod;
let data: DataMod;
let langs: typeof import("@/lib/actions/languages");
let library: typeof import("@/lib/actions/library");
let authPool: PgPool;

const run = Date.now();
const RUN = String(run);
const email = (n: string) => `itest-lang-${n}-${run}@entrelinhas.test`;
const slug = (n: string) => `itest-lang-${RUN}-${n}`;
const EN_MARKER = `ENDING-SECRET-${RUN}`;
const PT_MARKER = `FINAL-SECRETO-${RUN}`;

// 8 parágrafos de ~100 caracteres; amostra (~25%) = os 2 primeiros; o marcador só existe no último.
const para = (word: string, marker: string) =>
  Array.from({ length: 8 }, (_, i) => (i === 7 ? `${marker} ` : "") + `${word} ${i + 1}.`.padEnd(99, " x") + ".").join("\n\n");
const ptBody = para("Parágrafo", PT_MARKER);
const enBody = para("Paragraph", EN_MARKER);

const ids = {
  free: randomUUID(),
  premium: randomUUID(),
  admin: randomUUID(),
  a: randomUUID(), // pt-BR original com tradução en pronta (e narração en)
  b: randomUUID(), // original em inglês, sem traduções
  c: randomUUID(), // pt-BR com tradução es SEM texto (não pronta)
  d: randomUUID(), // pt-BR, parte 2 da série (só em português)
  cat: randomUUID(),
  ser: randomUUID(),
  chr: randomUUID(),
};
const narrationPath = `${ids.a}/en/narracao-teste.mp3`;
let savedWindows: Record<string, unknown>[] = [];

beforeAll(async () => {
  db = await import("@/lib/db/client");
  data = await import("@/lib/data");
  langs = await import("@/lib/actions/languages");
  library = await import("@/lib/actions/library");
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });
  for (const [k, id] of [["free", ids.free], ["premium", ids.premium], ["admin", ids.admin]] as const) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email(k),
      JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: k }),
    ]);
  }
  await db.withServiceDb(async (tx) => {
    savedWindows = (await tx.execute(sql`select * from public.monthly_free_stories`)).rows as Record<string, unknown>[];
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`update public.profiles set role = 'admin' where id = ${ids.admin}`);
    await tx.execute(sql`insert into public.stories (id, slug, title, synopsis, status, publish_at, original_language) values
      (${ids.a}, ${slug("a")}, ${"Noite " + RUN}, 'Sinopse da noite', 'published', now() - interval '3 days', 'pt-BR'),
      (${ids.b}, ${slug("b")}, ${"English only " + RUN}, 'An English synopsis', 'published', now() - interval '2 days', 'en'),
      (${ids.c}, ${slug("c")}, ${"Sem es " + RUN}, 'x', 'published', now() - interval '4 days', 'pt-BR'),
      (${ids.d}, ${slug("d")}, ${"Parte dois " + RUN}, 'x', 'published', now() - interval '1 day', 'pt-BR')`);
    await tx.execute(sql`insert into public.story_contents (story_id, body) select id, ${ptBody} from public.stories where slug like ${`itest-lang-${RUN}-%`} and original_language = 'pt-BR'`);
    await tx.execute(sql`insert into public.story_contents (story_id, body) values (${ids.b}, ${enBody})`);
    await tx.execute(sql`insert into public.story_translations (story_id, language, title, tagline, synopsis, narration_path, narration_seconds) values
      (${ids.a}, 'en', ${"Night " + RUN}, 'A tagline', 'Night synopsis', ${narrationPath}, 120),
      (${ids.c}, 'es', ${"Noche " + RUN}, '', '', null, null)`);
    // Só o corpo de `a` em inglês está pronto; o gatilho marca text_ready.
    await tx.execute(sql`insert into public.story_translation_contents (story_id, language, body, paragraph_seconds) values (${ids.a}, 'en', ${enBody}, '[0,10,20,30,40,50,60,70,80]'::jsonb)`);
    await tx.execute(sql`insert into public.categories (id, slug, name, description, published) values (${ids.cat}, ${slug("cat")}, 'Tema pt', 'Descrição pt', true)`);
    await tx.execute(sql`insert into public.category_translations (category_id, language, name, description) values (${ids.cat}, 'en', 'Theme en', 'Description en')`);
    await tx.execute(sql`insert into public.story_categories (story_id, category_id) values (${ids.a}, ${ids.cat}), (${ids.c}, ${ids.cat})`);
    await tx.execute(sql`insert into public.series (id, slug, title, synopsis, published) values (${ids.ser}, ${slug("ser")}, 'Série pt', 'Sinopse pt', true)`);
    await tx.execute(sql`insert into public.series_translations (series_id, language, title, synopsis) values (${ids.ser}, 'en', 'Series en', 'Synopsis en')`);
    await tx.execute(sql`insert into public.series_stories (story_id, series_id, position) values (${ids.a}, ${ids.ser}, 1), (${ids.d}, ${ids.ser}, 2)`);
    await tx.execute(sql`insert into public.characters (id, slug, name, kind, age, status) values (${ids.chr}, ${slug("chr")}, 'Personagem pt', 'individual', 30, 'published')`);
    await tx.execute(sql`insert into public.character_translations (character_id, language, name, bio) values (${ids.chr}, 'en', 'Character en', 'Bio en')`);
    await tx.execute(sql`insert into public.story_characters (story_id, character_id, role) values (${ids.a}, ${ids.chr}, 'protagonist')`);
  });
  const { storage } = await import("@/lib/storage");
  await storage("story-media").upload(narrationPath, Buffer.from("fake-mp3"), { contentType: "audio/mpeg" });
  const { applyBillingEvent } = await import("@/lib/billing");
  await applyBillingEvent({ userId: ids.premium, provider: "fake", providerRef: "lang1", status: "active", currentPeriodEnd: new Date(Date.now() + 30 * 86400_000), cancelAtPeriodEnd: false });
});

afterAll(async () => {
  await db.withServiceDb(async (tx) => {
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`delete from public.stories where slug like ${`itest-lang-${RUN}-%`}`);
    await tx.execute(sql`delete from public.series where slug like ${`itest-lang-${RUN}-%`}`);
    await tx.execute(sql`delete from public.categories where slug like ${`itest-lang-${RUN}-%`}`);
    await tx.execute(sql`delete from public.characters where slug like ${`itest-lang-${RUN}-%`}`);
    await tx.execute(sql`delete from public.languages where code in ('it', 'fr-CA')`);
    await tx.execute(sql`update public.languages set enabled = true where code in ('pt-BR', 'en', 'es', 'fr')`);
    for (const w of savedWindows) {
      await tx.execute(sql`insert into public.monthly_free_stories (id, story_id, starts_at, ends_at, created_by, created_at)
        values (${w.id}, ${w.story_id}, ${new Date(w.starts_at as string).toISOString()}, ${new Date(w.ends_at as string).toISOString()}, ${w.created_by ?? null}, ${new Date(w.created_at as string).toISOString()})`);
    }
  });
  await authPool.query("delete from users where email like $1", [`itest-lang-%-${run}@entrelinhas.test`]);
  await authPool.end();
  await db.closeDbPools();
});

const as = <T>(userId: string | null, fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withViewer(userId, fn);
const titles = async (f: Parameters<DataMod["getCatalog"]>[0]) => (await data.getCatalog({ q: RUN, ...f })).map((s) => s.title);

describe("catálogo e busca por idioma", () => {
  it("visitante vê o mesmo catálogo por idioma que a conta grátis (site aberto)", async () => {
    session.userId = null;
    expect(await titles({ lang: "en" })).toEqual([`English only ${RUN}`, `Night ${RUN}`]);
    expect(await titles({ lang: "es" })).toEqual([]);
    expect(await titles({ lang: "pt-BR" })).toEqual([`Parte dois ${RUN}`, `Noite ${RUN}`, `Sem es ${RUN}`]);
  });

  it("só aparecem histórias com texto pronto no idioma, com título traduzido; sem texto = cai fora", async () => {
    session.userId = ids.free;
    // pt-BR: as originais em português (a, c, d), mais recentes primeiro; b é original em inglês e sem tradução
    expect(await titles({ lang: "pt-BR" })).toEqual([`Parte dois ${RUN}`, `Noite ${RUN}`, `Sem es ${RUN}`]);
    // en: a (traduzida) e b (original); c/d não têm texto em inglês
    expect(await titles({ lang: "en" })).toEqual([`English only ${RUN}`, `Night ${RUN}`]);
    // es: a tradução de c existe mas SEM texto: não conta
    expect(await titles({ lang: "es" })).toEqual([]);
    // sem lang: comportamento antigo (tudo lançado)
    expect(await titles({})).toHaveLength(4);
  });

  it("items trazem languages[], narração e audio_available relativos ao idioma", async () => {
    session.userId = ids.free;
    const en = (await data.getCatalog({ q: RUN, lang: "en" })).find((s) => s.id === ids.a)!;
    expect(en).toMatchObject({ language: "en", title: `Night ${RUN}`, languages: ["pt-BR", "en"], narration_languages: ["en"], audio_available: true, has_narration: true });
    const pt = (await data.getCatalog({ q: RUN, lang: "pt-BR" })).find((s) => s.id === ids.a)!;
    expect(pt).toMatchObject({ language: "pt-BR", title: `Noite ${RUN}`, languages: ["pt-BR", "en"], audio_available: false, has_narration: false });
  });

  it("busca traduzida e sem acento", async () => {
    session.userId = ids.free;
    expect(await titles({ lang: "en", q: `night ${RUN}` })).toEqual([`Night ${RUN}`]);
    expect(await titles({ lang: "pt-BR", q: `NOITE ${RUN}` })).toEqual([`Noite ${RUN}`]);
    expect(await titles({ lang: "pt-BR", q: `parágrafo-inexistente ${RUN}` })).toEqual([]);
    expect(await titles({ lang: "pt-BR", q: `Parte dois ${RUN}`.replace("ê", "e") })).toEqual([`Parte dois ${RUN}`]);
  });

  it("idioma desativado some das listas de idiomas", async () => {
    await db.withServiceDb((tx) => tx.execute(sql`update public.languages set enabled = false where code = 'en'`));
    try {
      session.userId = ids.free;
      const a = (await data.getCatalog({ q: RUN, lang: "pt-BR" })).find((s) => s.id === ids.a)!;
      expect(a.languages).toEqual(["pt-BR"]);
      expect(a.narration_languages).toEqual([]);
      expect((await data.getLanguages({ enabledOnly: true })).map((l) => l.code)).not.toContain("en");
    } finally {
      await db.withServiceDb((tx) => tx.execute(sql`update public.languages set enabled = true where code = 'en'`));
    }
  });
});

describe("história, leitor e narração por idioma", () => {
  it("getStoryBySlug: no idioma pedido, ou fallback ao original com isFallback", async () => {
    session.userId = ids.free;
    const en = await data.getStoryBySlug(slug("a"), "en");
    expect(en).toMatchObject({ language: "en", isFallback: false });
    expect(en?.story.title).toBe(`Night ${RUN}`);
    const fr = await data.getStoryBySlug(slug("a"), "fr");
    expect(fr).toMatchObject({ language: "pt-BR", isFallback: true });
    expect(fr?.story.title).toBe(`Noite ${RUN}`);
  });

  it("conta grátis: amostra no idioma (traduzida), sem o fim e sem áudio", async () => {
    session.userId = ids.free;
    const r = await data.getStoryReading(ids.a, "en");
    expect(r?.mode).toBe("sample");
    if (r?.mode !== "sample") throw new Error("esperava amostra");
    expect(r.language).toBe("en");
    expect(r.originalLanguage).toBe("pt-BR");
    expect(r.body).toContain("Paragraph 1.");
    expect(r.body).not.toContain(EN_MARKER);
    expect(r.ratio).toBeGreaterThan(0.2);
    expect(r.ratio).toBeLessThan(0.3);
    // idioma sem texto pronto: amostra do original
    const fr = await data.getStoryReading(ids.a, "fr");
    expect(fr?.mode === "sample" && fr.language).toBe("pt-BR");
    expect(fr?.mode === "sample" && fr.body).toContain("Parágrafo 1.");
  });

  it("RLS: corpo da tradução só com acesso completo; metadados da tradução a conta grátis lê", async () => {
    const n = async (userId: string | null, table: string) =>
      as(userId, async (tx) => Number((await tx.execute(sql.raw(`select count(*)::int as n from public.${table} where story_id = '${ids.a}'`))).rows[0].n)).catch((e) => {
        if (db.pgErrorCode(e) === "42501") return 0;
        throw e;
      });
    expect(await n(ids.free, "story_translations")).toBe(1);
    expect(await n(ids.free, "story_translation_contents")).toBe(0);
    expect(await n(ids.premium, "story_translation_contents")).toBe(1);
    // Visitante = conta grátis: lê os metadados da tradução (história lançada), nunca o corpo de história paga.
    expect(await n(null, "story_translations")).toBe(1);
    expect(await n(null, "story_translation_contents")).toBe(0);
  });

  it("Premium: texto completo traduzido e narração do idioma (audioLang padrão = idioma do texto)", async () => {
    session.userId = ids.premium;
    const r = await data.getStoryReading(ids.a, "en");
    expect(r?.mode).toBe("full");
    if (r?.mode !== "full") throw new Error("esperava completo");
    expect(r.body).toContain(EN_MARKER);
    expect(r).toMatchObject({ language: "en", originalLanguage: "pt-BR", audioLanguage: "en", narrationSeconds: 120, narrationLanguages: ["en"] });
    expect(r.narrationUrl).toContain(narrationPath);
  });

  it("Premium lendo em português: a narração em inglês continua disponível só se pedida", async () => {
    session.userId = ids.premium;
    const pt = await data.getStoryReading(ids.a, "pt-BR");
    if (pt?.mode !== "full") throw new Error("esperava completo");
    expect(pt.body).toContain(PT_MARKER);
    expect(pt.narrationUrl).toBeNull(); // não há narração em português
    expect(pt.audioLanguage).toBeNull();
    expect(pt.narrationLanguages).toEqual(["en"]);
    const mixed = await data.getStoryReading(ids.a, "pt-BR", "en");
    if (mixed?.mode !== "full") throw new Error("esperava completo");
    expect(mixed.body).toContain(PT_MARKER);
    expect(mixed.audioLanguage).toBe("en");
    expect(mixed.narrationUrl).toContain(narrationPath);
  });

  it("assinatura de mídia: conta grátis não recebe a narração, Premium recebe", async () => {
    const { signStoryMediaFor } = await import("@/lib/story-media");
    expect((await signStoryMediaFor(ids.free, [narrationPath], 60, "en")).size).toBe(0);
    expect((await signStoryMediaFor(ids.premium, [narrationPath], 60, "en")).size).toBe(1);
    expect((await signStoryMediaFor(null, [narrationPath], 60, "en")).size).toBe(0);
  });
});

describe("progresso por idioma da narração", () => {
  it("position vale em qualquer idioma; audioSeconds só no mesmo idioma de áudio", async () => {
    session.userId = ids.premium;
    expect(await library.saveProgress({ storyId: ids.a, position: 0.4, audioSeconds: 48, audioLanguage: "en" })).toEqual({ ok: true });
    expect(await data.getProgress(ids.premium, ids.a, "en")).toMatchObject({ position: 0.4, audioSeconds: 48, audioLanguage: "en" });
    expect(await data.getProgress(ids.premium, ids.a, "pt-BR")).toMatchObject({ position: 0.4, audioSeconds: 0, audioLanguage: "en" });
    expect(await data.getProgress(ids.premium, ids.a)).toMatchObject({ audioSeconds: 48 });
    // idioma inexistente no banco: recusado (FK)
    expect(await library.saveProgress({ storyId: ids.a, audioSeconds: 5, audioLanguage: "xx" })).toMatchObject({ ok: false });
    // sem audioLanguage = narração do idioma original
    expect(await library.saveProgress({ storyId: ids.a, audioSeconds: 7 })).toEqual({ ok: true });
    expect(await data.getProgress(ids.premium, ids.a, "pt-BR")).toMatchObject({ audioSeconds: 7, audioLanguage: "pt-BR" });
  });
});

describe("categorias, séries e personagens por idioma", () => {
  it("categoria: contagem só de histórias com texto no idioma, nome traduzido", async () => {
    session.userId = ids.free;
    const pt = (await data.getCategories("pt-BR")).find((c) => c.slug === slug("cat"));
    expect(pt).toMatchObject({ name: "Tema pt", published_stories: 2 });
    const en = (await data.getCategories("en")).find((c) => c.slug === slug("cat"));
    expect(en).toMatchObject({ name: "Theme en", description: "Description en", published_stories: 1 });
    expect((await data.getCategories("fr")).find((c) => c.slug === slug("cat"))).toBeUndefined();
    const page = await data.getCategoryBySlug(slug("cat"), "en");
    expect(page?.category.name).toBe("Theme en");
    expect(page?.stories.map((s) => s.id)).toEqual([ids.a]);
    expect(await data.getCategoryBySlug(slug("cat"), "fr")).toBeNull();
  });

  it("série: Parte X de N conta só as histórias disponíveis no idioma", async () => {
    session.userId = ids.free;
    const pt = await data.getSeriesBySlug(slug("ser"), "pt-BR");
    expect(pt?.total).toBe(2);
    expect(pt?.parts.map((p) => p.part)).toEqual([1, 2]);
    const en = await data.getSeriesBySlug(slug("ser"), "en");
    expect(en?.series).toMatchObject({ title: "Series en", synopsis: "Synopsis en", published_stories: 1 });
    expect(en?.total).toBe(1);
    expect(en?.parts.map((p) => [p.part, p.story.id])).toEqual([[1, ids.a]]);
    expect(await data.getSeriesBySlug(slug("ser"), "fr")).toBeNull();
    expect(await data.getSeriesForStory(ids.a, "en")).toMatchObject({ part: 1, total: 1, next: null });
    expect(await data.getSeriesForStory(ids.a, "pt-BR")).toMatchObject({ part: 1, total: 2 });
  });

  it("personagem: nome/bio traduzidos e some do idioma sem história", async () => {
    session.userId = ids.free;
    const en = await data.getCharacterBySlug(slug("chr"), "en");
    expect(en?.character).toMatchObject({ name: "Character en", bio: "Bio en" });
    expect(en?.stories.map((s) => s.id)).toEqual([ids.a]);
    expect(await data.getCharacterBySlug(slug("chr"), "fr")).toBeNull();
    expect((await data.getCharacterBySlug(slug("chr"), "pt-BR"))?.character.name).toBe("Personagem pt");
  });
});

describe("actions de idioma", () => {
  it("setLanguage: valida contra languages.enabled, grava cookie e profiles.locale", async () => {
    session.userId = ids.free;
    cookieJar.set.length = 0;
    expect(await langs.setLanguage("en")).toEqual({ ok: true });
    expect(cookieJar.set.at(-1)).toMatchObject({ name: "entrelinhas_lang", value: "en", opts: { httpOnly: false, maxAge: 60 * 60 * 24 * 365 } });
    const loc = await db.withServiceDb(async (tx) => (await tx.execute(sql`select locale from public.profiles where id = ${ids.free}::uuid`)).rows[0].locale);
    expect(loc).toBe("en");
    expect(await langs.setLanguage("xx")).toEqual({ ok: false, error: "invalid_language" });
    expect(await langs.setLanguage("<script>")).toEqual({ ok: false, error: "invalid_language" });
    await db.withServiceDb((tx) => tx.execute(sql`update public.languages set enabled = false where code = 'fr'`));
    expect(await langs.setLanguage("fr")).toEqual({ ok: false, error: "language_disabled" });
    expect(cookieJar.set.at(-1)?.value).toBe("en"); // nada novo gravado
    await db.withServiceDb((tx) => tx.execute(sql`update public.languages set enabled = true where code = 'fr'`));
  });

  it("setLanguage de visitante: só o cookie", async () => {
    session.userId = null;
    cookieJar.set.length = 0;
    expect(await langs.setLanguage("es")).toEqual({ ok: true });
    expect(cookieJar.set).toHaveLength(1);
  });

  it("admin: cria, edita, ativa/desativa; pt-BR não sai; leitora comum é barrada", async () => {
    const fd = (o: Record<string, string>) => {
      const f = new FormData();
      for (const [k, v] of Object.entries(o)) f.append(k, v);
      return f;
    };
    session.userId = ids.free;
    await expect(langs.listLanguagesAdmin()).rejects.toThrow(/NEXT_REDIRECT/);

    session.userId = ids.admin;
    expect((await langs.listLanguagesAdmin()).map((l) => l.code)).toEqual(expect.arrayContaining(["pt-BR", "en", "es", "fr"]));
    expect(await langs.createLanguage(fd({ code: "IT", name: "Italiano", native_name: "Italiano", tts_language: "it" }))).toEqual({ ok: true, code: "it" });
    expect(await langs.createLanguage(fd({ code: "it", name: "Italiano", native_name: "Italiano", tts_language: "it" }))).toMatchObject({ ok: false, error: expect.stringContaining("Já existe") });
    expect(await langs.createLanguage(fd({ code: "FR-ca", name: "Francês (Canadá)", native_name: "Français (Canada)", tts_language: "fr-CA" }))).toEqual({ ok: true, code: "fr-CA" });
    expect(await langs.createLanguage(fd({ code: "não valido", name: "x", native_name: "x", tts_language: "x1" }))).toMatchObject({ ok: false });
    expect(await langs.updateLanguage(fd({ code: "it", name: "Italiano (Itália)", native_name: "Italiano", tts_language: "it-IT" }))).toEqual({ ok: true });
    expect(await langs.setLanguageEnabled("it", false)).toEqual({ ok: true });
    expect((await data.getLanguages({ enabledOnly: true })).map((l) => l.code)).not.toContain("it");
    expect(await langs.setLanguageEnabled("it", true)).toEqual({ ok: true });
    expect(await langs.setLanguageEnabled("pt-BR", false)).toMatchObject({ ok: false });
    expect((await data.getLanguages({ enabledOnly: true })).map((l) => l.code)).toContain("pt-BR");
    expect(await langs.setLanguageEnabled("zz", false)).toMatchObject({ ok: false });
    // idioma criado já aceita setLanguage
    session.userId = ids.free;
    expect(await langs.setLanguage("it")).toEqual({ ok: true });
  });
});
