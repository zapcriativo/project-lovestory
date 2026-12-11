// Storage S3 (MinIO/S3 local) + regra de acesso a story-media + rota /media. Precisa de `pnpm db:pg:up` (Postgres e S3 local).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureBucket, rawDeletePrefix, configureLocalS3 } from "./s3-helper";

const appUrl = process.env.DATABASE_URL_APP || "postgres://app_authenticator:dev-authenticator-local@127.0.0.1:56432/entrelinhas";
const svcUrl = process.env.DATABASE_URL_SERVICE || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";
const authUrl = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
for (const u of [appUrl, svcUrl, authUrl]) if (!["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("Só Postgres local.");
process.env.DATABASE_URL_APP = appUrl;
process.env.DATABASE_URL_SERVICE = svcUrl;
process.env.DATABASE_POOL_MAX = "1";
configureLocalS3();

import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

let storageMod: typeof import("@/lib/storage");
let media: typeof import("@/lib/story-media");
let db: typeof import("@/lib/db/client");
let route: typeof import("@/app/media/[bucket]/[...path]/route");
let authPool: PgPool;

const run = Date.now();
const email = (n: string) => `itest-stor-${n}-${run}@entrelinhas.test`;
const U = { free: randomUUID(), premium: randomUUID(), expired: randomUUID(), admin: randomUUID() };
const GA = { act: randomUUID() }; // ato publicado do Prazer Guiado criado só por este arquivo
const S = { paid: randomUUID(), always: randomUUID(), monthly: randomUUID(), other: randomUUID() };
const KINDS = ["narracao.mp3", "cena.webp", "intima.webp", "ouvir.webp", "musica.mp3"];
const MIME: Record<string, string> = { mp3: "audio/mpeg", webp: "image/webp" };
let savedWindows: Record<string, unknown>[] = [];

beforeAll(async () => {
  await ensureBucket();
  storageMod = await import("@/lib/storage");
  media = await import("@/lib/story-media");
  db = await import("@/lib/db/client");
  route = await import("@/app/media/[bucket]/[...path]/route");
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });
  for (const [k, id] of Object.entries(U)) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [id, email(k), JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: k })]);
  }
  await db.withServiceDb(async (tx) => {
    savedWindows = (await tx.execute(sql`select * from public.monthly_free_stories`)).rows as Record<string, unknown>[];
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`insert into public.stories (id, slug, title, status, publish_at, always_free) values
      (${S.paid}, ${`itest-stor-${run}-p`}, 'p', 'published', now() - interval '3 days', false),
      (${S.always}, ${`itest-stor-${run}-a`}, 'a', 'published', now() - interval '3 days', true),
      (${S.monthly}, ${`itest-stor-${run}-m`}, 'm', 'published', now() - interval '3 days', false),
      (${S.other}, ${`itest-stor-${run}-o`}, 'o', 'published', now() - interval '3 days', false)`);
    await tx.execute(sql`insert into public.monthly_free_stories (story_id, starts_at, ends_at) values (${S.monthly}, now() - interval '1 day', now() + interval '20 days')`);
  });
  await db.withServiceDb((tx) => tx.execute(sql`update public.profiles set role = 'admin' where id = ${U.admin}`));
  const { applyBillingEvent } = await import("@/lib/billing");
  const inDays = (d: number) => new Date(Date.now() + d * 86400_000);
  await applyBillingEvent({ userId: U.premium, provider: "fake", providerRef: "s1", status: "active", currentPeriodEnd: inDays(30), cancelAtPeriodEnd: false });
  await applyBillingEvent({ userId: U.expired, provider: "fake", providerRef: "s2", status: "expired", currentPeriodEnd: inDays(-1), cancelAtPeriodEnd: false });
  for (const id of Object.values(S)) {
    for (const f of KINDS) {
      const r = await storageMod.storage("story-media").upload(`${id}/${f}`, Buffer.from("0123456789".repeat(30)), { contentType: MIME[f.split(".")[1]], upsert: true });
      if (r.error) throw r.error;
    }
  }
}, 60_000);

afterAll(async () => {
  for (const id of Object.values(S)) await rawDeletePrefix(`story-media/${id}/`);
  await rawDeletePrefix(`covers/itest-${run}/`);
  await rawDeletePrefix(`character-avatars/itest-${run}/`);
  await rawDeletePrefix(`story-media/itest-${run}/`);
  await rawDeletePrefix(`guided-media/linhas/itest-stor-${run}-`);
  await db.withServiceDb(async (tx) => {
    await tx.execute(sql`delete from public.monthly_free_stories`);
    await tx.execute(sql`delete from public.stories where slug like ${`itest-stor-${run}-%`}`);
    await tx.execute(sql`delete from public.guided_lines where text like ${`itest-stor-${run}-%`}`);
    await tx.execute(sql`delete from public.guided_acts where id = ${GA.act}`);
    for (const w of savedWindows) {
      await tx.execute(sql`insert into public.monthly_free_stories (id, story_id, starts_at, ends_at, created_by, created_at)
        values (${w.id}, ${w.story_id}, ${new Date(w.starts_at as string).toISOString()}, ${new Date(w.ends_at as string).toISOString()}, ${w.created_by ?? null}, ${new Date(w.created_at as string).toISOString()})`);
    }
  });
  await authPool.query("delete from users where email like $1", [`itest-stor-%-${run}@entrelinhas.test`]);
  await authPool.end();
  await db.closeDbPools();
});

describe("(a) operações de storage", () => {
  it("upload, list paginado, download e remove em lote", async () => {
    const b = storageMod.storage("story-media");
    const base = `itest-${run}/ops`;
    for (let i = 0; i < 5; i++) expect((await b.upload(`${base}/f${i}.webp`, Buffer.from(`x${i}`), { contentType: "image/webp" })).error).toBeNull();
    expect((await b.upload(`${base}/f0.webp`, Buffer.from("y"), { contentType: "image/webp" })).error).not.toBeNull(); // sem upsert
    expect((await b.upload(`${base}/f0.webp`, Buffer.from("y"), { contentType: "image/webp", upsert: true })).error).toBeNull();
    const p1 = await b.list(base, { limit: 2, offset: 0 });
    const p2 = await b.list(base, { limit: 2, offset: 2 });
    const p3 = await b.list(base, { limit: 2, offset: 4 });
    expect([...p1.data!, ...p2.data!, ...p3.data!].map((x) => x.name)).toEqual(["f0.webp", "f1.webp", "f2.webp", "f3.webp", "f4.webp"]);
    expect(p3.data).toHaveLength(1);
    expect(await (await b.download(`${base}/f1.webp`)).data!.text()).toBe("x1");
    expect((await b.download(`${base}/nao.webp`)).error).not.toBeNull();
    expect((await b.remove([0, 1, 2].map((i) => `${base}/f${i}.webp`))).error).toBeNull();
    expect((await b.list(base)).data!.map((x) => x.name)).toEqual(["f3.webp", "f4.webp"]);
    await b.remove([`${base}/f3.webp`, `${base}/f4.webp`]);
  });

  it("(f) recusa MIME e tamanho inválidos, e caminho com ..", async () => {
    const b = storageMod.storage("covers");
    expect((await b.upload(`itest-${run}/a.gif`, Buffer.from("x"), { contentType: "image/gif" })).error?.message).toMatch(/não aceito/);
    expect((await b.upload(`itest-${run}/a.webp`, Buffer.alloc(10 * 1024 * 1024 + 1), { contentType: "image/webp" })).error?.message).toMatch(/limite/);
    expect((await b.upload(`itest-${run}/../x.webp`, Buffer.from("x"), { contentType: "image/webp" })).error).not.toBeNull();
    expect((await storageMod.storage("story-media").upload(`itest-${run}/a.pdf`, Buffer.from("x"), { contentType: "application/pdf" })).error).not.toBeNull();
    expect(storageMod.validateUpload("story-media", "a/b.mp3", 100 * 1024 * 1024, "audio/mpeg")).toBeNull();
    expect(storageMod.validateUpload("story-media", "a/b.mp3", 100 * 1024 * 1024 + 1, "audio/mpeg")).toMatch(/limite/);
  });

  it("o driver em memória é recusado em produção", async () => {
    const prev = [process.env.STORAGE_TEST_DRIVER, process.env.NODE_ENV];
    vi.stubEnv("STORAGE_TEST_DRIVER", "memory");
    vi.stubEnv("NODE_ENV", "production");
    expect(() => storageMod.storage("covers")).toThrow(/produção/);
    vi.unstubAllEnvs();
    expect(prev).toBeDefined();
  });
});

describe("(b) URLs assinadas só com acesso", () => {
  const sign = (who: string | null, story: string) => media.signStoryMediaFor(who, KINDS.map((k) => `${story}/${k}`));
  it("visitante e conta grátis: nada, em história não liberada (chamando direto a função)", async () => {
    expect((await sign(null, S.paid)).size).toBe(0);
    expect((await sign(null, S.other)).size).toBe(0);
    expect((await media.signStoryMediaFor(null, [`../${S.always}/x.mp3`, "qualquer/coisa.mp3"])).size).toBe(0);
    expect((await sign(U.free, S.paid)).size).toBe(0);
    expect((await sign(U.free, S.other)).size).toBe(0);
    expect((await sign(U.expired, S.paid)).size).toBe(0); // Premium expirada volta ao grátis
    expect((await media.signStoryMediaFor(U.free, [`../${S.always}/x.mp3`, "qualquer/coisa.mp3"])).size).toBe(0);
  });
  it("Premium, sempre grátis e grátis do mês recebem tudo (áudio, íntima, listen, música)", async () => {
    expect((await sign(U.premium, S.paid)).size).toBe(KINDS.length);
    expect((await sign(U.free, S.always)).size).toBe(KINDS.length);
    expect((await sign(U.free, S.monthly)).size).toBe(KINDS.length);
    // visitante (sem conta) também: abertas a todos. O banco decide como papel anon.
    expect((await sign(null, S.always)).size).toBe(KINDS.length);
    expect((await sign(null, S.monthly)).size).toBe(KINDS.length);
    expect((await sign(U.expired, S.always)).size).toBe(KINDS.length);
  });
  it("amostra grátis: só as imagens COMUNS que caem dentro dela (nunca íntima, áudio ou fora da amostra)", async () => {
    const ids = { cena: randomUUID(), intima: randomUUID(), ouvir: randomUUID(), musica: randomUUID() };
    const p = Array.from({ length: 8 }, (_, n) => `Parágrafo ${n + 1}. ${"palavra ".repeat(12)}`.trim());
    const body = [p[0], `{{asset:${ids.cena}}}`, ...p.slice(1, 6), `{{asset:${ids.intima}}}`, ...p.slice(6)].join("\n\n");
    await db.withServiceDb(async (tx) => {
      await tx.execute(sql`insert into public.story_assets (id, story_id, kind, path) values
        (${ids.cena}, ${S.other}, 'image', ${`${S.other}/cena.webp`}),
        (${ids.intima}, ${S.other}, 'intimate_image', ${`${S.other}/intima.webp`}),
        (${ids.ouvir}, ${S.other}, 'listen_image', ${`${S.other}/ouvir.webp`}),
        (${ids.musica}, ${S.other}, 'music', ${`${S.other}/musica.mp3`})`);
      await tx.execute(sql`insert into public.story_contents (story_id, body, listen_plan) values (${S.other}, ${body},
        ${JSON.stringify({ paragraphSeconds: p.map((_, i) => i * 10), estimated: false, images: [{ assetId: ids.ouvir, paragraph: 1, intimate: false }] })}::jsonb)`);
    });
    const signed = await sign(U.free, S.other);
    expect([...signed.keys()].sort()).toEqual([`${S.other}/cena.webp`, `${S.other}/ouvir.webp`]);
    // visitante = conta grátis: as mesmas imagens comuns da amostra, nada além
    expect([...(await sign(null, S.other)).keys()].sort()).toEqual([`${S.other}/cena.webp`, `${S.other}/ouvir.webp`]);
    // a URL assinada abre de verdade
    expect((await fetch(signed.get(`${S.other}/cena.webp`)!)).status).toBe(200);
    // o que o leitor recebe (lib/data.ts): só a amostra, com o arquivo das comuns
    const data = await import("@/lib/data");
    const r = await db.withViewer(U.free, (tx) => data.readStoryTextFromDb(tx, S.other));
    expect(r?.mode).toBe("sample");
    expect(r?.inline.map((i) => [i.asset_id, i.source, i.paragraph, i.intimate, i.locked])).toEqual([
      [ids.cena, "text", 0, false, false],
      [ids.ouvir, "listen", 1, false, false],
    ]);
    // a íntima fora da amostra não aparece nem como cadeado; com o plano mudando para dentro da amostra, vira cadeado
    await db.withServiceDb((tx) => tx.execute(sql`update public.story_contents set listen_plan = jsonb_set(listen_plan, '{images}',
      ${JSON.stringify([{ assetId: ids.ouvir, paragraph: 1, intimate: true }])}::jsonb) where story_id = ${S.other}`));
    expect([...(await sign(U.free, S.other)).keys()]).toEqual([`${S.other}/cena.webp`]);
    const locked = await db.withViewer(U.free, (tx) => data.readStoryTextFromDb(tx, S.other));
    expect(locked?.inline.find((i) => i.asset_id === ids.ouvir)).toMatchObject({ intimate: true, locked: true, path: null });
    // Premium: tudo
    expect((await sign(U.premium, S.other)).size).toBe(KINDS.length);
    await db.withServiceDb(async (tx) => {
      await tx.execute(sql`delete from public.story_contents where story_id = ${S.other}`);
      await tx.execute(sql`delete from public.story_assets where story_id = ${S.other}`);
    });
  });
  it("grátis do mês fora da janela volta a negar", async () => {
    await db.withServiceDb((tx) => tx.execute(sql`update public.monthly_free_stories set ends_at = now() - interval '1 second', starts_at = now() - interval '2 days' where story_id = ${S.monthly}`));
    expect((await sign(U.free, S.monthly)).size).toBe(0);
  });
});

describe("(b2) Prazer Guiado: continuar, pular e partes (audio_parts) só para Premium/admin", () => {
  const P = {
    intro: `linhas/itest-stor-${run}-intro.mp3`,
    cont: `linhas/itest-stor-${run}-continuar.mp3`,
    skip: `linhas/itest-stor-${run}-pular.mp3`,
    main: `linhas/itest-stor-${run}-parte-1.mp3`,
    two: `linhas/itest-stor-${run}-parte-2.mp3`,
    off: `linhas/itest-stor-${run}-fora-do-catalogo.mp3`,
  };
  const gated = [P.cont, P.skip, P.main, P.two];
  const signG = (who: string | null, paths: string[]) => import("@/lib/guided-media").then((m) => m.signGuidedMediaFor(who, paths));
  beforeAll(async () => {
    for (const p of [P.intro, P.cont, P.skip, P.main, P.two, P.off]) {
      const r = await storageMod.storage("guided-media").upload(p, Buffer.from("0123456789".repeat(30)), { contentType: "audio/mpeg", upsert: true });
      if (r.error) throw r.error;
    }
    await db.withServiceDb(async (tx) => {
      await tx.execute(sql`insert into public.guided_acts (id, slug, name, phase, category, published) values (${GA.act}, ${`itest-stor-${run}-ato`}, 'ato', 'ato', 'posicao', true)`);
      await tx.execute(sql`insert into public.guided_lines (kind, level, text, audio_path, audio_seconds, published) values
        ('intro', 1, ${`itest-stor-${run}-intro`}, ${P.intro}, 3, true),
        ('continuar', 1, ${`itest-stor-${run}-continuar`}, ${P.cont}, 2, true),
        ('pular', 1, ${`itest-stor-${run}-pular`}, ${P.skip}, 2, true)`);
      await tx.execute(sql`insert into public.guided_lines (act_id, kind, level, text, audio_path, audio_seconds, audio_parts, published) values
        (${GA.act}, 'incentivo', 1, ${`itest-stor-${run}-partes`}, ${P.main}, 4,
         ${JSON.stringify([{ path: P.main, seconds: 2, music: "play", text: "Vai" }, { path: P.two, seconds: 2, music: null, text: "assim" }, { path: null, seconds: 0, music: "pause", text: "" }])}::jsonb, true)`);
    });
  }, 30_000);

  it("visitante e conta grátis: nenhum arquivo de continuar, pular ou das partes", async () => {
    expect((await signG(null, gated)).size).toBe(0);
    expect((await signG(U.free, gated)).size).toBe(0);
    expect((await signG(U.expired, gated)).size).toBe(0);
  });
  it("conta grátis lê só a introdução", async () => {
    expect([...(await signG(U.free, [P.intro, ...gated])).keys()]).toEqual([P.intro]);
  });
  it("Premium e admin recebem continuar, pular e os arquivos de TODAS as partes", async () => {
    expect([...(await signG(U.premium, gated)).keys()].sort()).toEqual([...gated].sort());
    expect([...(await signG(U.admin, gated)).keys()].sort()).toEqual([...gated].sort());
  });
  it("caminho fora do catálogo: ninguém recebe (nem admin)", async () => {
    for (const who of [U.free, U.premium, U.admin]) expect((await signG(who, [P.off, `linhas/itest-stor-${run}-parte-3.mp3`])).size).toBe(0);
  });
  it("a URL assinada de uma parte abre de verdade", async () => {
    const url = (await signG(U.premium, [P.two])).get(P.two)!;
    expect((await fetch(url)).status).toBe(200);
  });
});

describe("(c) URL assinada: Range e expiração", () => {
  it("devolve 206 com Range e expira", async () => {
    const path = `${S.always}/narracao.mp3`;
    const url = (await media.signStoryMediaFor(U.free, [path], 2)).get(path)!;
    const ranged = await fetch(url, { headers: { Range: "bytes=0-99" } });
    expect(ranged.status).toBe(206);
    expect((await ranged.arrayBuffer()).byteLength).toBe(100);
    expect(ranged.headers.get("content-range")).toMatch(/^bytes 0-99\/300$/);
    expect((await fetch(url)).status).toBe(200);
    await new Promise((r) => setTimeout(r, 3500));
    expect((await fetch(url)).status).toBe(403);
  });
  it("sem a assinatura o arquivo é inacessível (bucket privado)", async () => {
    const url = (await media.signStoryMediaFor(U.free, [`${S.always}/cena.webp`])).get(`${S.always}/cena.webp`)!;
    expect((await fetch(url.split("?")[0])).status).toBeGreaterThanOrEqual(400);
  });
});

describe("(d) rota /media", () => {
  const get = (bucket: string, path: string[], init?: RequestInit, m: "GET" | "HEAD" = "GET") =>
    (m === "GET" ? route.GET : route.HEAD)(new Request(`http://x/media/${bucket}/${path.join("/")}`, init), { params: Promise.resolve({ bucket, path }) });
  it("entrega covers e avatars com cache e tipo corretos; HEAD e ETag", async () => {
    const name = `${Date.now()}.webp`;
    await storageMod.storage("covers").upload(`itest-${run}/${name}`, Buffer.from("img"), { contentType: "image/webp" });
    await storageMod.storage("character-avatars").upload(`itest-${run}/${name}`, Buffer.from("img"), { contentType: "image/webp" });
    for (const b of ["covers", "character-avatars"]) {
      const r = await get(b, [`itest-${run}`, name]);
      expect(r.status).toBe(200);
      expect(r.headers.get("content-type")).toBe("image/webp");
      expect(r.headers.get("cache-control")).toContain("immutable");
      expect(await r.text()).toBe("img");
      const h = await get(b, [`itest-${run}`, name], undefined, "HEAD");
      expect(h.status).toBe(200);
      const etag = h.headers.get("etag");
      expect(etag).toBeTruthy();
      expect((await get(b, [`itest-${run}`, name], { headers: { "if-none-match": etag! } })).status).toBe(304);
    }
  });
  it("rejeita story-media, guided-media, act-references, bucket desconhecido, .. e %2F", async () => {
    expect((await get("story-media", [S.always, "cena.webp"])).status).toBe(404);
    // Prazer Guiado e referências de pose: só por URL assinada, nunca pela rota pública.
    expect((await get("guided-media", ["linhas", "x.mp3"])).status).toBe(404);
    expect((await get("act-references", ["x.webp"])).status).toBe(404);
    expect((await get("outro", ["a", "b.webp"])).status).toBe(404);
    expect((await get("covers", ["..", "story-media", S.always, "cena.webp"])).status).toBe(404);
    expect((await get("covers", [`itest-${run}`, ".."])).status).toBe(404);
    expect((await get("covers", [`a/../b`])).status).toBe(404);
    expect((await get("covers", [`itest-${run}`, "inexistente.webp"])).status).toBe(404);
  });
});
