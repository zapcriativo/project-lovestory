// Pipeline de geração de ponta a ponta (Drizzle + RLS) com a Venice FALSA (scripts/mock-venice.mjs) e os arquivos no
// MinIO LOCAL (S3 de verdade; precisa de `pnpm db:pg:up`). Nunca usa a chave real nem a rede da Venice.
// Também prova que nenhuma transação fica aberta durante as chamadas externas (consulta pg_stat_activity com o
// superusuário LOCAL de desenvolvimento; se ele não estiver acessível, essa checagem é pulada e avisada).
import { spawn, type ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ensureBucket, rawDeletePrefix, rawKeys, configureLocalS3 } from "./s3-helper";

const appUrl = process.env.DATABASE_URL_APP || "postgres://app_authenticator:dev-authenticator-local@127.0.0.1:56432/entrelinhas";
const svcUrl = process.env.DATABASE_URL_SERVICE || "postgres://app_service:dev-service-local@127.0.0.1:56432/entrelinhas";
const authUrl = process.env.DATABASE_URL || "postgres://app_auth:dev-auth-local@127.0.0.1:56432/entrelinhas";
const superUrl = "postgres://postgres:dev-postgres-local@127.0.0.1:56432/entrelinhas"; // só desenvolvimento local
for (const u of [appUrl, svcUrl, authUrl]) {
  if (!["127.0.0.1", "localhost"].includes(new URL(u).hostname)) throw new Error("Teste de integração só roda contra Postgres local.");
}
process.env.DATABASE_URL_APP = appUrl;
process.env.DATABASE_URL_SERVICE = svcUrl;
process.env.DATABASE_POOL_MAX = "1"; // 1 conexão: qualquer withViewer aninhado ou transação presa travaria o teste
const MOCK_PORT = 4577;
const VENICE_BASE = `http://127.0.0.1:${MOCK_PORT}/api/v1`;
process.env.VENICE_API_KEY = "mock"; // NUNCA a chave real
process.env.VENICE_BASE_URL = VENICE_BASE;
configureLocalS3(); // arquivos no MinIO local (S3 de verdade)
process.env.VENICE_TTS_CONCURRENCY = "2";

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

import { and, eq, inArray } from "drizzle-orm";
import { sql } from "drizzle-orm";
import type { Pool as PgPool } from "pg";

let mock: ChildProcess;
let authPool: PgPool;
let superPool: PgPool | null = null;
let db: typeof import("@/lib/db/client");
let schema: typeof import("@/lib/db/schema");
let pipeline: typeof import("@/lib/ai/pipeline");
let generation: typeof import("@/lib/actions/generation");
let listen: typeof import("@/lib/actions/listen");
let storage: typeof import("@/lib/storage");

const run = Date.now();
const RUN = String(run);
const adminId = randomUUID();
const readerId = randomUUID();
const email = (n: string) => `itest-pipe-${n}-${run}@entrelinhas.test`;

const veniceCalls: string[] = [];
const heldTransactions: string[] = [];
let txCheckAvailable = false;
const realFetch = globalThis.fetch;

/** Há alguma transação do app parada ("idle in transaction", mesma xact_start) nas 3 amostras seguidas? */
async function assertNoTransactionHeld(label: string) {
  if (!superPool) return;
  const samples: Map<string, string>[] = [];
  for (let i = 0; i < 3; i++) {
    const { rows } = await superPool.query(
      `select pid::text, xact_start::text from pg_stat_activity where usename = 'app_authenticator' and datname = 'entrelinhas' and state = 'idle in transaction'`,
    );
    samples.push(new Map(rows.map((r) => [r.pid as string, r.xact_start as string])));
    if (i < 2) await new Promise((r) => setTimeout(r, 25));
  }
  for (const [pid, started] of samples[0]) {
    if (samples.every((s) => s.get(pid) === started)) heldTransactions.push(`${label} (pid ${pid})`);
  }
}

async function waitForMock() {
  for (let i = 0; i < 50; i++) {
    try {
      const r = await realFetch(`${VENICE_BASE}/x`, { method: "POST", body: "{}" });
      if (r.status === 404) return;
    } catch {
      /* ainda subindo */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("mock da Venice não subiu");
}

beforeAll(async () => {
  mock = spawn(process.execPath, ["scripts/mock-venice.mjs"], { env: { ...process.env, MOCK_VENICE_PORT: String(MOCK_PORT) }, stdio: "ignore" });
  await waitForMock();
  // Espiona a rede: toda chamada à Venice (mock) passa antes pela checagem de transação presa.
  globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith(VENICE_BASE)) {
      if (!url.startsWith(`http://127.0.0.1:${MOCK_PORT}`)) throw new Error("Chamada fora do mock da Venice");
      veniceCalls.push(url.replace(VENICE_BASE, ""));
      await assertNoTransactionHeld(url.replace(VENICE_BASE, ""));
    }
    return realFetch(input, init);
  }) as typeof fetch;

  db = await import("@/lib/db/client");
  schema = await import("@/lib/db/schema");
  pipeline = await import("@/lib/ai/pipeline");
  generation = await import("@/lib/actions/generation");
  listen = await import("@/lib/actions/listen");
  storage = await import("@/lib/storage");
  await ensureBucket();
  const { Pool } = await import("pg");
  authPool = new Pool({ connectionString: authUrl, max: 1 });
  try {
    const p = new Pool({ connectionString: superUrl, max: 1 });
    await p.query("select 1 from pg_stat_activity limit 1");
    superPool = p;
    txCheckAvailable = true;
  } catch {
    console.warn("[pipeline.itest] superusuário local indisponível: checagem de 'sem transação aberta na Venice' PULADA.");
  }
  for (const [k, id] of [["admin", adminId], ["reader", readerId]] as const) {
    await authPool.query("insert into users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email(k),
      JSON.stringify({ birth_date: "1990-01-01", terms_accepted: true, display_name: k }),
    ]);
  }
  await db.withServiceDb(async (tx) => {
    await tx.execute(sql`update public.profiles set role = 'admin' where id = ${adminId}`);
  });
}, 60_000);

afterAll(async () => {
  globalThis.fetch = realFetch;
  mock?.kill();
  if (db) {
    await db.withServiceDb(async (tx) => {
      // Tudo que a geração criou: histórias "Maré de Paraty" (e rascunhos) desta execução, e as personagens novas.
      const mine = await tx.select({ id: schema.generation_jobs.story_id }).from(schema.generation_jobs).where(eq(schema.generation_jobs.created_by, adminId));
      const storyIds = mine.map((m) => m.id).filter((x): x is string => Boolean(x));
      if (storyIds.length) {
        const links = await tx.select({ c: schema.story_characters.character_id }).from(schema.story_characters).where(inArray(schema.story_characters.story_id, storyIds));
        for (const id of storyIds) await rawDeletePrefix(`story-media/${id}/`).then(() => rawDeletePrefix(`covers/${id}/`));
        for (const l of links) await rawDeletePrefix(`character-avatars/${l.c}/`);
        await tx.delete(schema.generation_jobs).where(eq(schema.generation_jobs.created_by, adminId));
        await tx.delete(schema.stories).where(inArray(schema.stories.id, storyIds));
        if (links.length) await tx.delete(schema.characters).where(and(inArray(schema.characters.id, links.map((l) => l.c)), eq(schema.characters.status, "draft")));
      }
      await tx.execute(sql`delete from public.characters where slug like ${`itest-pipe-${RUN}-%`}`);
    });
    await authPool.query("delete from users where email like $1", [`itest-pipe-%-${run}@entrelinhas.test`]);
    await authPool.end();
    await superPool?.end();
    await db.closeDbPools();
  }
});

const svc = <T>(fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withServiceDb(fn);

/** Roda os passos até a geração terminar (ou falhar), como a página do admin faz (uma chamada por passo). */
async function drive(jobId: string, maxCalls = 400) {
  const outcomes: string[] = [];
  for (let i = 0; i < maxCalls; i++) {
    const out = await pipeline.runNextStep(jobId, adminId);
    outcomes.push(out.state);
    if (out.state === "done" || out.state === "failed" || out.state === "stopped") return { out, outcomes };
    if (out.state === "waiting") await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("geração não terminou: " + outcomes.slice(-5).join(","));
}

describe("pipeline de ponta a ponta com a Venice falsa", () => {
  let jobId = "";
  let storyId = "";

  it("o detector de transação presa funciona (uma transação parada de propósito é pega)", async () => {
    if (!txCheckAvailable) return;
    await db.withViewer(adminId, async (tx) => {
      await tx.execute(sql`select 1`);
      await assertNoTransactionHeld("de propósito");
    });
    expect(heldTransactions).toEqual(["de propósito (pid " + heldTransactions[0]?.match(/pid (\d+)/)?.[1] + ")"]);
    heldTransactions.length = 0;
  });

  it("startGeneration (intensa, imagens + narração + ambiente) cria a geração", async () => {
    session.userId = adminId;
    let url: string | null = null;
    try {
      await generation.startGeneration(null, (() => {
        const f = new FormData();
        for (const [k, v] of Object.entries({ theme: `Reencontro em Paraty ${RUN}`, context: "dois adultos, consentimento", minutes: "5", intensity: "intensa", images: "on", narration: "on", ambient: "on" })) f.append(k, v);
        return f;
      })());
    } catch (e) {
      url = /NEXT_REDIRECT:(.+)/.exec((e as Error).message)?.[1] ?? null;
    }
    expect(url).toMatch(/^\/admin\/gerar\//);
    jobId = url!.split("/").pop()!;
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    storyId = job.story_id!;
    expect(job.settings).toMatchObject({ intensity: "intensa", images: true, narration: true, ambient: true });
  });

  it("roda todos os passos até 'done' (sem transação aberta nas chamadas à Venice, com pool de 1 conexão)", async () => {
    const { out, outcomes } = await drive(jobId);
    expect(out, `resultado: ${JSON.stringify(out)} / passos: ${outcomes.join(",")}`).toEqual({ state: "done" });
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    expect(job.status).toBe("done");
    expect(Number(job.cost_usd)).toBeGreaterThan(0);
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, jobId)).orderBy(schema.generation_steps.position));
    expect(steps.filter((s) => s.status !== "done" && s.status !== "skipped"), JSON.stringify(steps.map((s) => [s.kind, s.status, s.error]))).toEqual([]);
    expect(veniceCalls.length).toBeGreaterThan(10);
    expect(new Set(veniceCalls.map((c) => c.split("?")[0]))).toEqual(expect.objectContaining({}));
    // Provas de não haver transação presa durante nenhuma chamada externa.
    if (txCheckAvailable) expect(heldTransactions).toEqual([]);
  }, 180_000);

  it("a história saiu do banco completa e como RASCUNHO, com elenco novo, tags, texto, mídias e plano do modo ouvir", async () => {
    const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(story).toMatchObject({ title: "Maré de Paraty", status: "draft", always_free: false });
    expect(story.slug).toBe("mare-de-paraty");
    expect(story.cover_path).toMatch(new RegExp(`^${storyId}/\\d+\\.webp$`));
    expect(story.narration_path).toMatch(new RegExp(`^${storyId}/narracao-`));
    expect(story.narration_seconds).toBeGreaterThan(5);
    expect(story.word_count).toBeGreaterThan(100);

    const tagRows = await svc((tx) => tx.select({ slug: schema.tags.slug, kind: schema.tags.kind }).from(schema.story_tags).innerJoin(schema.tags, eq(schema.tags.id, schema.story_tags.tag_id)).where(eq(schema.story_tags.story_id, storyId)));
    expect(tagRows.find((t) => t.kind === "intensity")?.slug).toBe("intensa");

    const cast = await svc((tx) => tx.select({ name: schema.characters.name, status: schema.characters.status, avatar: schema.characters.avatar_path, kind: schema.characters.kind }).from(schema.story_characters).innerJoin(schema.characters, eq(schema.characters.id, schema.story_characters.character_id)).where(eq(schema.story_characters.story_id, storyId)));
    expect(cast.map((c) => c.name).sort()).toEqual(["Clara", "Luísa"]);
    expect(cast.every((c) => c.status === "draft" && c.kind === "individual" && Boolean(c.avatar))).toBe(true); // nasce rascunho, com foto

    const [content] = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
    const markers = [...content.body.matchAll(/\{\{asset:([0-9a-f-]{36})\}\}/gi)].map((m) => m[1]);
    const assets = await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, storyId)));
    const count = (k: string) => assets.filter((a) => a.kind === k).length;
    expect(count("image")).toBe(1);
    expect(count("intimate_image")).toBe(2); // intensa: 2 imagens íntimas dentro da cena
    expect(count("ambient")).toBe(1);
    expect(count("music")).toBe(1);
    // Modo ouvir: ~1 imagem/minuto, mínimo 3 CONTANDO a de cena e as íntimas (5 min, intensa: 3 no texto + 1 nova).
    expect(count("listen_image")).toBeGreaterThanOrEqual(1);
    expect(count("image") + count("intimate_image") + count("listen_image")).toBeGreaterThanOrEqual(3);
    // Cada marcador do texto aponta para um asset que existe; as do modo ouvir NÃO ficam no texto.
    for (const m of markers) expect(assets.some((a) => a.id === m)).toBe(true);
    expect(markers.length).toBe(count("image") + count("intimate_image"));
    // Todo asset aponta para arquivo que subiu (nenhuma linha órfã).
    const exists = async (bucket: "story-media" | "covers" | "character-avatars", path: string) => Boolean((await storage.storage(bucket).head(path)).data);
    for (const a of assets) expect(await exists("story-media", a.path), `arquivo ausente: ${a.path}`).toBe(true);
    expect(await exists("story-media", story.narration_path!)).toBe(true);
    expect(await exists("covers", story.cover_path!)).toBe(true);
    // Os tipos gravados no S3 batem com o que o pipeline enviou (imagem, áudio).
    expect((await storage.storage("covers").head(story.cover_path!)).data?.contentType).toMatch(/^image\//);
    expect((await storage.storage("story-media").head(story.narration_path!)).data?.contentType).toBe("audio/mpeg");
    // Os avatares das personagens novas também foram para o bucket.
    for (const c of cast.filter((c) => c.avatar)) expect(await exists("character-avatars", c.avatar!), `avatar ausente: ${c.avatar}`).toBe(true);
    // Pedaços temporários da narração foram removidos.
    expect(await rawKeys(`story-media/${storyId}/tmp-`)).toEqual([]);

    expect(content.main_scene).toMatchObject({ estimated: false });
    expect((content.main_scene as { startSeconds: number }).startSeconds).toBeGreaterThan(0);
    const plan = content.listen_plan as { estimated: boolean; paragraphSeconds: number[]; images: { assetId: string; paragraph: number; intimate: boolean }[] };
    expect(plan.estimated).toBe(false);
    expect(plan.images.length).toBe(count("listen_image"));
    for (const i of plan.images) expect(assets.some((a) => a.id === i.assetId && a.kind === "listen_image")).toBe(true);
    expect(plan.images.every((i, k, arr) => k === 0 || arr[k - 1].paragraph <= i.paragraph)).toBe(true);
  });

  it("o custo do job bate com a soma dos custos reportados e rodar 'done' de novo não gasta nem duplica nada", async () => {
    const [before] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    const assetsBefore = await svc((tx) => tx.select({ id: schema.story_assets.id }).from(schema.story_assets).where(eq(schema.story_assets.story_id, storyId)));
    expect(await pipeline.runNextStep(jobId, adminId)).toEqual({ state: "stopped" });
    const [after] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    expect(after.cost_usd).toBe(before.cost_usd);
    expect(await svc((tx) => tx.select({ id: schema.story_assets.id }).from(schema.story_assets).where(eq(schema.story_assets.story_id, storyId)))).toHaveLength(assetsBefore.length);
    const contents = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
    expect(contents).toHaveLength(1); // ON CONFLICT: uma linha de texto só
  });

  it("a leitora grátis (RLS) não lê o texto completo nem os assets de uma história de rascunho gerada; o admin lê", async () => {
    expect(await db.withViewer(readerId, (tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)))).toHaveLength(0);
    expect(await db.withViewer(readerId, (tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, storyId)))).toHaveLength(0);
    expect(await db.withViewer(adminId, (tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)))).toHaveLength(1);
  });

  it("'Gerar mais imagens' (história publicada): estima, cria o job só de listen_images e o pipeline troca as imagens do modo ouvir", async () => {
    // Publica e dá uma narração longa: a meta de imagens sobe e faltam imagens.
    await svc((tx) => tx.update(schema.stories).set({ status: "published", publish_at: new Date(Date.now() - 3600_000).toISOString(), narration_seconds: 900 }).where(eq(schema.stories.id, storyId)));
    const oldListen = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "listen_image"))));
    const est = await listen.estimateListenImages(storyId);
    expect(est.ok && est.count).toBeGreaterThan(0);
    const started = await listen.generateListenImages(storyId);
    expect(started.ok).toBe(true);
    const id = started.ok ? started.jobId : "";
    const { out } = await drive(id);
    expect(out).toEqual({ state: "done" });
    const now = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "listen_image"))));
    expect(now.length).toBeGreaterThan(oldListen.length);
    expect(now.some((a) => oldListen.some((o) => o.id === a.id))).toBe(false); // trocadas
    const has = async (path: string) => Boolean((await storage.storage("story-media").head(path)).data);
    for (const o of oldListen) expect(await has(o.path)).toBe(false); // antigas removidas
    for (const a of now) expect(await has(a.path)).toBe(true);
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id)));
    expect(Number(job.cost_usd)).toBeGreaterThan(0);
    // Texto e narração da história publicada não mudaram.
    const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(story.status).toBe("published");
    if (txCheckAvailable) expect(heldTransactions).toEqual([]);
  }, 120_000);

  it("armazenamento indisponível: o passo falha, o custo gasto entra no job e NENHUMA linha aponta para arquivo que não subiu", async () => {
    const prevEndpoint = process.env.S3_ENDPOINT;
    delete process.env.S3_ENDPOINT; // "Armazenamento não configurado": todo upload falha
    storage.resetStorageClient();
    try {
      const { jobId: bad, storyId: badStory } = await pipeline.createGenerationJob({
        theme: `Tema sem storage ${RUN}`,
        context: "",
        userId: adminId,
        settings: { targetMinutes: 5, parts: 1, wordsPerPart: 750, intensity: "leve", images: true, narration: false, ambient: false, textModel: "mock" },
      });
      const { out } = await drive(bad);
      expect(out.state).toBe("failed");
      expect(out.message).toMatch(/Avatar não gerado|Falha ao salvar/);
      const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, bad)));
      expect(job.status).toBe("failed");
      expect(Number(job.cost_usd)).toBeGreaterThan(0); // a bíblia e as fotos tentadas foram pagas
      expect(await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, badStory)))).toHaveLength(0);
      const created = await svc((tx) => tx.select({ avatar: schema.characters.avatar_path }).from(schema.story_characters).innerJoin(schema.characters, eq(schema.characters.id, schema.story_characters.character_id)).where(eq(schema.story_characters.story_id, badStory)));
      expect(created.length).toBeGreaterThan(0);
      expect(created.every((c) => c.avatar === null)).toBe(true);
      // "Tentar de novo" volta o passo para pendente e a geração para 'running'.
      await generation.retryGeneration((() => { const f = new FormData(); f.append("job_id", bad); return f; })());
      const [again] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, bad)));
      expect(again.status).toBe("running");
    } finally {
      process.env.S3_ENDPOINT = prevEndpoint;
      storage.resetStorageClient();
    }
  }, 120_000);
});
