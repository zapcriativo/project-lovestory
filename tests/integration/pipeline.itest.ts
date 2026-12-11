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
let translations: typeof import("@/lib/actions/translations");

const run = Date.now();
const RUN = String(run);
const adminId = randomUUID();
const readerId = randomUUID();
const email = (n: string) => `itest-pipe-${n}-${run}@entrelinhas.test`;

const veniceCalls: string[] = [];
/** Prompts enviados a /image/generate (para provar que a imagem de cena leva a roupa e o lugar da passagem). */
const imagePrompts: string[] = [];
/** Pedidos à fila de áudio (som ambiente): prompt e modelo, na ordem em que saíram. */
const audioQueue: { model: string; prompt: string }[] = [];
/** Pedidos de TTS (idioma enviado e voz), na ordem em que saíram. */
const speechCalls: { language: string | null; voice: string }[] = [];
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
      if (url.endsWith("/image/generate") && typeof init?.body === "string") imagePrompts.push(String(JSON.parse(init.body).prompt ?? ""));
      if (url.endsWith("/audio/speech") && typeof init?.body === "string") {
        const b = JSON.parse(init.body);
        speechCalls.push({ language: b.language ?? null, voice: String(b.voice ?? "") });
      }
      if (url.endsWith("/audio/queue") && typeof init?.body === "string") {
        const b = JSON.parse(init.body);
        audioQueue.push({ model: String(b.model ?? ""), prompt: String(b.prompt ?? "") });
      }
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
  translations = await import("@/lib/actions/translations");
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
      await tx.execute(sql`delete from public.categories where slug like ${`itest-pipe-${RUN}-%`}`);
    });
    await authPool.query("delete from users where email like $1", [`itest-pipe-%-${run}@entrelinhas.test`]);
    await authPool.end();
    await superPool?.end();
    await db.closeDbPools();
  }
});

const svc = <T>(fn: (tx: import("@/lib/db/client").Tx) => Promise<T>) => db.withServiceDb(fn);

/** Muda no mock o que vem borrado/recusado a seguir (ex.: "edit:99,intimate:99"; vazio = nada). */
async function mockBlur(spec: string) {
  const r = await realFetch(`http://127.0.0.1:${MOCK_PORT}/__mock/blur`, { method: "POST", body: JSON.stringify({ spec }) });
  expect(r.status).toBe(200);
}

const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.append(k, v);
  return f;
};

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
        // Atos escolhidos pelo admin, NA ORDEM (campo repetido `acts`).
        for (const a of ["oral_69", "de_quatro", "em_pe"]) f.append("acts", a);
        return f;
      })());
    } catch (e) {
      url = /NEXT_REDIRECT:(.+)/.exec((e as Error).message)?.[1] ?? null;
    }
    expect(url).toMatch(/^\/admin\/gerar\//);
    jobId = url!.split("/").pop()!;
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    storyId = job.story_id!;
    expect(job.settings).toMatchObject({ intensity: "intensa", images: true, narration: true, ambient: true, acts: ["oral_69", "de_quatro", "em_pe"] });
  });

  it("startGeneration sem atos sorteia o padrão (4, o 1º sempre sexo oral) e recusa ato inválido", async () => {
    session.userId = adminId;
    const submit = async (extra: string[]) => {
      let url: string | null = null;
      let state: { error?: string } | undefined;
      try {
        const f = new FormData();
        for (const [k, v] of Object.entries({ theme: `Padrão de atos ${RUN}`, minutes: "3", intensity: "leve" })) f.append(k, v);
        for (const a of extra) f.append("acts", a);
        state = (await generation.startGeneration(null, f)) as { error?: string } | undefined;
      } catch (e) {
        url = /NEXT_REDIRECT:(.+)/.exec((e as Error).message)?.[1] ?? null;
      }
      return { url, state };
    };
    const ok = await submit([]);
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, ok.url!.split("/").pop()!)));
    const acts = (job.settings as { acts: string[] }).acts;
    expect(acts).toHaveLength(4);
    expect(["oral_ela", "oral_ele", "oral_69"]).toContain(acts[0]);
    expect(new Set(acts).size).toBe(4);
    const bad = await submit(["de_quatro", "nao_existe"]);
    expect(bad.url).toBeNull();
    expect(bad.state?.error).toBe("Ato ou posição inválido.");
  });

  it("categoryIds: createGenerationJob liga a história rascunho às categorias (e só a elas); sem categorias nada é ligado", async () => {
    const mk = async (n: string) =>
      (await svc((tx) => tx.insert(schema.categories).values({ slug: `itest-pipe-${RUN}-${n}`, name: `Categoria ${n}`, published: true }).returning({ id: schema.categories.id })))[0].id;
    const [c1, c2] = [await mk("a"), await mk("b")];
    const settings = { targetMinutes: 3, parts: 1, wordsPerPart: 450, intensity: "leve" as const, images: false, narration: false, ambient: false, textModel: "mock" };
    const linked = async (id: string) => (await svc((tx) => tx.select().from(schema.story_categories).where(eq(schema.story_categories.story_id, id)))).map((l) => l.category_id).sort();

    const withCats = await pipeline.createGenerationJob({ theme: `Com categorias ${RUN}`, context: "", userId: adminId, settings: { ...settings, categoryIds: [c1, c2, c1] } });
    expect(await linked(withCats.storyId)).toEqual([c1, c2].sort());
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, withCats.jobId)));
    expect(job.settings).toMatchObject({ categoryIds: [c1, c2, c1] });
    const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, withCats.storyId)));
    expect(story.status).toBe("draft"); // nasce como rascunho, como sempre

    const without = await pipeline.createGenerationJob({ theme: `Sem categorias ${RUN}`, context: "", userId: adminId, settings });
    expect(await linked(without.storyId)).toEqual([]);
  });

  it("1ª pessoa e conto anônimo: a bíblia grava narradora e assinatura na história, a assinatura não entra no texto e os jobs derivados herdam o ponto de vista", async () => {
    const settings = { targetMinutes: 3, parts: 1, wordsPerPart: 450, intensity: "leve" as const, images: false, narration: false, ambient: false, textModel: "mock" };
    const read = async (id: string) => {
      const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, id)));
      const [content] = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, id)));
      const narrator = story.narrator_character_id ? (await svc((tx) => tx.select().from(schema.characters).where(eq(schema.characters.id, story.narrator_character_id!))))[0] : null;
      return { story, body: content?.body ?? "", narrator };
    };

    // Padrão (3ª pessoa): colunas padrão, sem narradora nem assinatura.
    const third = await pipeline.createGenerationJob({ theme: `Terceira pessoa ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(third.jobId)).out).toEqual({ state: "done" });
    const t = await read(third.storyId);
    expect(t.story).toMatchObject({ point_of_view: "third", format: "story", narrator_character_id: null, signature_name: null, signature_city: null });

    // 1ª pessoa (a IA escolhe quem narra): a narradora é uma personagem da história.
    const firstJob = await pipeline.createGenerationJob({ theme: `Primeira pessoa ${RUN}`, context: "", userId: adminId, settings: { ...settings, pointOfView: "first" } });
    expect((await drive(firstJob.jobId)).out).toEqual({ state: "done" });
    const f = await read(firstJob.storyId);
    expect(f.story).toMatchObject({ point_of_view: "first", format: "story", signature_name: null });
    expect(f.narrator?.name).toBe("Clara");
    const [firstRow] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, firstJob.jobId)));
    expect((firstRow.bible as { narrator: string }).narrator).toBe("Clara");

    // Conto anônimo: força 1ª pessoa e grava a assinatura (NÃO no texto).
    const anonJob = await pipeline.createGenerationJob({ theme: `Anônimo ${RUN}`, context: "", userId: adminId, settings: { ...settings, format: "anonymous" } });
    expect((await drive(anonJob.jobId)).out).toEqual({ state: "done" });
    const a = await read(anonJob.storyId);
    expect(a.story).toMatchObject({ point_of_view: "first", format: "anonymous", signature_name: "Sidney", signature_city: "Paraty" });
    expect(a.narrator?.name).toBe("Clara");
    expect(a.body).not.toContain("Sidney");
    expect(a.body.length).toBeGreaterThan(100);

    // Renarrar: o job derivado lê o ponto de vista da história.
    const narration = await pipeline.createNarrationJob({ storyId: anonJob.storyId, userId: adminId });
    const [nJob] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, narration.jobId)));
    expect(nJob.settings).toMatchObject({ pointOfView: "first", format: "anonymous", narratorId: a.story.narrator_character_id });
    const [thirdNarration] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, third.jobId)));
    expect(thirdNarration.settings).toMatchObject({ pointOfView: "third", format: "story" });
  }, 120_000);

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
    expect(story.slug).toMatch(/^mare-de-paraty(-\d+)?$/); // sufixo se já houver rascunhos de outras execuções no banco local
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
    expect(count("intimate_image")).toBe(3); // intensa: 1 imagem íntima por ato escolhido (3 atos)
    expect(count("ambient")).toBe(0); // ambiente por trecho: faixas `ambient_scene`, não a faixa única
    expect(count("ambient_scene")).toBe(3);
    expect(count("music")).toBe(1);
    // Modo ouvir: ~1 imagem/minuto, mínimo 3 CONTANDO a de cena e as íntimas. Aqui as 4 do texto (cena + 3 atos) já
    // cobrem a meta da narração curta do mock: nenhuma extra (as imagens dos atos não ganham repetição).
    const narrationTarget = Math.max(3, Math.round(story.narration_seconds! / 60));
    expect(count("listen_image")).toBe(Math.max(0, narrationTarget - 4));
    expect(count("image") + count("intimate_image") + count("listen_image")).toBeGreaterThanOrEqual(3);
    const [listenStep] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, jobId), eq(schema.generation_steps.kind, "listen_images"))));
    if (count("listen_image") === 0) expect((listenStep.result as { skipped?: string }).skipped).toMatch(/^Já há imagens suficientes: 4 imagens no modo ouvir \(4 da cena e íntimas\), meta \d+\.$/);
    // As extras não caem dentro da cena íntima (já ilustrada ato por ato) e nenhuma é íntima.
    const scene0 = content.main_scene as { startParagraph?: number; endParagraph?: number } | null;
    const planImgs = (content.listen_plan as { images: { paragraph: number; intimate: boolean }[] }).images;
    expect(planImgs.every((i) => !i.intimate)).toBe(true);
    if (scene0?.startParagraph !== undefined && scene0.endParagraph !== undefined) {
      for (const i of planImgs) expect(i.paragraph >= scene0.startParagraph && i.paragraph <= scene0.endParagraph).toBe(false);
    }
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

  it("as imagens íntimas saíram do Seedream (edição a partir dos avatares, /image/multi-edit), com poses diferentes e o modelo registrado", async () => {
    expect(veniceCalls).toContain("/image/multi-edit");
    const [step] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, jobId), eq(schema.generation_steps.kind, "intimate_image"))));
    const result = step.result as { images: { asset_id: string; model: string; fallback: boolean; pose: string }[]; model: string; models: string[]; fallbacks: number };
    expect(result.images).toHaveLength(3); // uma por ato
    // Seedream de edição mais barato (preços de 11/12/2026): 1 imagem base = seedream-v5-5-edit; 2 avatares, com ou sem referência de pose = seedream-v4-edit.
    for (const m of result.models) expect(m).toMatch(/^seedream-v(5-5|4)-edit$/);
    expect(result.model).toBe(result.models[0]);
    expect(result.fallbacks).toBe(0);
    expect(new Set(result.images.map((i) => i.pose)).size).toBe(3); // posições diferentes
    expect(result.images.map((i) => (i as { act?: string }).act)).toEqual(["oral_69", "de_quatro", "em_pe"]);
    // cada imagem entra no parágrafo do seu ato, em ordem, sem repetir parágrafo
    const after = result.images.map((i) => (i as unknown as { after_paragraph: number }).after_paragraph);
    expect([...after].sort((x, y) => x - y)).toEqual(after);
    expect(new Set(after).size).toBe(3);
    // o Qwen devolve PNG: o arquivo e o tipo gravados acompanham
    const assets = await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.id, result.images[0].asset_id)));
    expect(assets[0].path).toMatch(/intima-.+\.png$/);
    expect((await storage.storage("story-media").head(assets[0].path)).data?.contentType).toBe("image/png");
    // a posição de cada íntima foi gravada na análise da cena
    const [scene] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, jobId), eq(schema.generation_steps.kind, "intimate_scene"))));
    const moments = (scene.result as { moments: { pose: string; act?: string }[] }).moments;
    expect(moments.map((m) => m.pose)).toEqual(result.images.map((i) => i.pose));
    // os atos escolhidos ficam no resultado da cena e as poses das imagens combinam com o ato de cada uma
    const sceneResult = scene.result as { acts?: string[] };
    expect(sceneResult.acts).toEqual(["oral_69", "de_quatro", "em_pe"]);
    const { posesForAct } = await import("@/lib/ai/acts");
    expect(moments.map((m) => m.act)).toEqual(["oral_69", "de_quatro", "em_pe"]);
    moments.forEach((m) => expect(posesForAct(m.act)).toContain(m.pose));
  });

  it("a imagem de cena leva só quem está na passagem, com a roupa e o lugar do texto (e nada do vocabulário explícito)", async () => {
    const scenePrompts = imagePrompts.filter((p) => /editorial illustration for a romance story/i.test(p));
    expect(scenePrompts.length).toBeGreaterThan(0);
    const wide = scenePrompts.find((p) => /cinematic wide composition/i.test(p))!;
    expect(wide).toMatch(/ONLY these people appear/);
    expect(wide).toMatch(/Outfits in this scene[^:]*: .* in an elegant black evening dress and heels/);
    expect(wide).toMatch(/Place, time and light of this exact moment[^:]*: rainy street outside a seaside bar at night/);
    const listen = scenePrompts.find((p) => /Square editorial/i.test(p));
    if (listen) expect(listen).toMatch(/Outfits in this scene[^:]*: a light summer dress and sandals/);
    for (const p of scenePrompts) expect(p).not.toMatch(/fuck|chup|buceta|blowjob/i);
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

  it("som ambiente por trecho: a análise dividiu em 3 lugares, uma faixa cada, plano contíguo no banco, sem segundos e sem texto explícito", async () => {
    const [content] = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
    const assets = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "ambient_scene"))));
    const total = (await import("@/lib/story-text")).storyParagraphs(content.body).length;
    const plan = content.ambient_plan as { segments: { startParagraph: number; endParagraph: number; startAnchor: string; label: string; prompt: string; assetId: string }[] };
    // O mock devolve Bar, Corredor (1 parágrafo, fundido no vizinho maior), Rua à noite, Quarto.
    expect(plan.segments.map((x) => x.label)).toEqual(["Bar", "Rua à noite", "Quarto"]);
    expect(plan.segments[0].startParagraph).toBe(0);
    expect(plan.segments.at(-1)!.endParagraph).toBe(total - 1);
    plan.segments.forEach((x, i) => i > 0 && expect(x.startParagraph).toBe(plan.segments[i - 1].endParagraph + 1));
    expect(plan.segments.every((x) => x.startAnchor.length > 5)).toBe(true);
    // Segundos nunca ficam no plano gravado.
    expect(JSON.stringify(plan)).not.toMatch(/Seconds|seconds/);
    // Cada trecho aponta para uma faixa ambient_scene que subiu para o Storage.
    expect(assets).toHaveLength(3);
    for (const x of plan.segments) {
      const a = assets.find((y) => y.id === x.assetId);
      expect(a?.path, `faixa do trecho ${x.label}`).toMatch(new RegExp(`^${storyId}/ambiente-\\d-[0-9a-f]{8}\\.mp3$`));
      expect(Boolean((await storage.storage("story-media").head(a!.path)).data)).toBe(true);
    }
    // Uma fila por trecho, todas de uma vez; prompt em inglês com o prefixo, até 450 caracteres, sem vocabulário explícito.
    const { AMBIENT_PREFIX, AMBIENT_PROMPT_LIMIT } = await import("@/lib/ai/ambient");
    const sent = audioQueue.filter((q) => q.model === "elevenlabs-sound-effects-v2");
    expect(sent.map((q) => q.prompt)).toEqual(plan.segments.map((x) => x.prompt));
    for (const q of sent) {
      expect(q.prompt.startsWith(AMBIENT_PREFIX)).toBe(true);
      expect(q.prompt.length).toBeLessThanOrEqual(AMBIENT_PROMPT_LIMIT);
      expect(q.prompt).not.toMatch(/moan|sex|nude|naked|fuck|orgasm/i);
    }
    expect(sent[0].prompt).toContain("bar interior");
    expect(sent[1].prompt).not.toMatch(/bar interior/i); // saiu do bar: o trecho seguinte não tem som de bar
    // Passos: análise (sem fallback) e ambiente (3 faixas); custo do ambiente = soma das faixas.
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, jobId)).orderBy(schema.generation_steps.position));
    const kinds = steps.map((st) => st.kind);
    expect(kinds.indexOf("ambient_plan")).toBe(kinds.indexOf("ambient") - 1);
    expect(kinds.indexOf("narration")).toBeLessThan(kinds.indexOf("ambient_plan"));
    expect(steps.find((st) => st.kind === "ambient_plan")!.result).toMatchObject({ fallback: false });
    expect(steps.find((st) => st.kind === "ambient")!.result).toMatchObject({ count: 3 });
    expect(steps.find((st) => st.kind === "ambient")!.status).toBe("done");
  });

  describe("ambiente por trecho em história existente (generateAmbient)", () => {
    const sceneAssets = () => svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "ambient_scene"))));
    const planOf = async () => (await svc((tx) => tx.select({ p: schema.story_contents.ambient_plan }).from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId))))[0].p as { segments: { label: string; assetId: string; prompt: string }[] };
    const mockAmbient = (cfg: { segments?: number; fail?: boolean }) => realFetch(`http://127.0.0.1:${MOCK_PORT}/__mock/ambient`, { method: "POST", body: JSON.stringify(cfg) });
    const exists = async (path: string) => Boolean((await storage.storage("story-media").head(path)).data);
    let ambientJobId = "";

    it("estimateAmbient mostra o custo máximo (análise + 5 faixas) e não cria nada; generateAmbient cria os 2 passos e reaproveita o job em andamento", async () => {
      session.userId = adminId;
      const ambientActions = await import("@/lib/actions/ambient");
      const jobsBefore = await svc((tx) => tx.select({ id: schema.generation_jobs.id }).from(schema.generation_jobs).where(eq(schema.generation_jobs.story_id, storyId)));
      const est = await ambientActions.estimateAmbient(storyId);
      expect(est).toMatchObject({ ok: true, maxSegments: 5, secondsPerTrack: 20, runningJobId: null });
      expect(est.ok && est.estimatedCostUsd).toBeCloseTo(0.008 + 5 * 0.046, 4);
      expect(await svc((tx) => tx.select({ id: schema.generation_jobs.id }).from(schema.generation_jobs).where(eq(schema.generation_jobs.story_id, storyId)))).toHaveLength(jobsBefore.length);
      expect(await ambientActions.estimateAmbient(randomUUID())).toEqual({ ok: false, error: "História não encontrada." });
      expect(await ambientActions.estimateAmbient("x")).toEqual({ ok: false, error: "História inválida." });

      const gen = await ambientActions.generateAmbient(storyId);
      expect(gen).toMatchObject({ ok: true, maxSegments: 5 });
      if (!gen.ok) throw new Error("não gerou");
      const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, gen.jobId)).orderBy(schema.generation_steps.position));
      expect(steps.map((x) => [x.position, x.kind, x.status])).toEqual([[0, "ambient_plan", "pending"], [1, "ambient", "pending"]]);
      expect(await ambientActions.generateAmbient(storyId)).toMatchObject({ ok: true, jobId: gen.jobId });
      expect(await ambientActions.estimateAmbient(storyId)).toMatchObject({ ok: true, runningJobId: gen.jobId });
      ambientJobId = gen.jobId;
    });

    it("troca segura: com as faixas novas ainda na fila, o ambiente antigo continua; ao terminar, antigo some (banco e arquivos) e o plano aponta para as novas", async () => {
      await mockAmbient({ segments: 2, fail: false });
      const olds = await sceneAssets();
      const oldPlan = await planOf();
      expect(olds).toHaveLength(3);
      const queued = audioQueue.length;
      // 1º passo: análise; 2º: enfileira (waiting). Nada do antigo mudou até todas voltarem.
      expect(await pipeline.runNextStep(ambientJobId, adminId)).toEqual({ state: "advanced" });
      expect(await pipeline.runNextStep(ambientJobId, adminId)).toEqual({ state: "waiting" });
      expect(audioQueue.length - queued).toBe(2); // uma fila por trecho, todas de uma vez
      const [waiting] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, ambientJobId), eq(schema.generation_steps.kind, "ambient"))));
      expect(waiting.status).toBe("waiting");
      expect((waiting.result as { tracks: { queueId: string }[] }).tracks).toHaveLength(2);
      expect(waiting.external_id).toBe((waiting.result as { tracks: { queueId: string }[] }).tracks[0].queueId);
      expect((await sceneAssets()).map((a) => a.id).sort()).toEqual(olds.map((a) => a.id).sort());
      expect((await planOf()).segments.map((x) => x.assetId)).toEqual(oldPlan.segments.map((x) => x.assetId));
      for (const o of olds) expect(await exists(o.path)).toBe(true);

      const { out } = await drive(ambientJobId);
      expect(out).toEqual({ state: "done" });
      const now = await sceneAssets();
      expect(now).toHaveLength(2);
      expect(now.some((a) => olds.some((o) => o.id === a.id))).toBe(false);
      for (const o of olds) expect(await exists(o.path), `arquivo antigo deveria ter sido apagado: ${o.path}`).toBe(false);
      for (const a of now) expect(await exists(a.path)).toBe(true);
      const plan = await planOf();
      expect(plan.segments.map((x) => x.label)).toEqual(["Bar", "Rua à noite"]);
      expect(plan.segments.map((x) => x.assetId).sort()).toEqual(now.map((a) => a.id).sort());
      // Custo do job: análise (US$ 0,004 do mock) + 2 faixas de 20 s.
      const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, ambientJobId)));
      expect(Number(job.cost_usd)).toBeCloseTo(0.004 + 2 * 0.046, 4);
      // A história publicada/rascunho não mudou de estado nem de texto.
      expect(await svc((tx) => tx.select({ id: schema.story_assets.id }).from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "ambient"))))).toHaveLength(0);
    }, 60_000);

    it("leitura: getStoryReading devolve as faixas por trecho (URL assinada, segundos exatos da narração); a amostra grátis não vê plano nem faixa; admin lista os trechos", async () => {
      const dataMod = await import("@/lib/data");
      const { storyParagraphs } = await import("@/lib/story-text");
      const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
      const [content] = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
      const total = storyParagraphs(content.body).length;
      const scene = await sceneAssets();

      session.userId = adminId;
      const reading = await dataMod.getStoryReading(storyId);
      expect(reading?.mode).toBe("full");
      if (reading?.mode !== "full") throw new Error("esperava o texto completo");
      const tracks = reading.ambientTracks!;
      expect(tracks.map((t) => t.label)).toEqual(["Bar", "Rua à noite"]);
      expect(tracks.every((t) => /^https?:\/\//.test(t.url))).toBe(true);
      expect(tracks[0].startParagraph).toBe(0);
      expect(tracks.at(-1)!.endParagraph).toBe(total - 1);
      expect(tracks[1].startParagraph).toBe(tracks[0].endParagraph + 1);
      // Segundos da narração atual (exatos: o listen_plan tem paragraphSeconds); o último trecho vai até o fim.
      const plan = content.listen_plan as { paragraphSeconds: number[] };
      expect(tracks[0].startSeconds).toBe(plan.paragraphSeconds[0]);
      expect(tracks[1].startSeconds).toBe(plan.paragraphSeconds[tracks[1].startParagraph]);
      expect(tracks[0].endSeconds).toBe(tracks[1].startSeconds);
      expect(tracks[1].endSeconds).toBe(story.narration_seconds);
      expect(tracks.every((t) => !t.estimated)).toBe(true);
      // As faixas do ambiente não entram em `assets` (texto) e a faixa única legada segue null.
      for (const a of scene) expect(reading.assets[a.id]).toBeUndefined();
      expect(reading.ambientUrl).toBeNull();

      // Admin: trechos com rótulo, prompt, parágrafos, segundos e URL assinada de cada faixa.
      const adminView = await dataMod.getAmbientForAdmin(storyId);
      expect(adminView.legacyUrl).toBeNull();
      expect(adminView.paragraphs).toBe(total);
      expect(adminView.tracks!.map((t) => [t.label, t.startParagraph, t.endParagraph, t.estimated])).toEqual(tracks.map((t) => [t.label, t.startParagraph, t.endParagraph, t.estimated]));
      expect(adminView.tracks!.every((t) => t.prompt.startsWith("Seamless loopable ambience") && /^https?:\/\//.test(t.url ?? ""))).toBe(true);
      expect(adminView.tracks![1].endSeconds).toBe(story.narration_seconds);

      // Leitora grátis (história publicada): só a amostra; nenhuma faixa, nenhum plano e nenhuma URL do ambiente.
      await svc((tx) => tx.update(schema.stories).set({ status: "published", publish_at: new Date(Date.now() - 3600_000).toISOString() }).where(eq(schema.stories.id, storyId)));
      session.userId = readerId;
      const sample = await dataMod.getStoryReading(storyId);
      expect(sample?.mode).toBe("sample");
      expect(sample && "ambientTracks" in sample).toBe(false);
      expect(JSON.stringify(sample)).not.toContain("ambiente-");
      expect(await db.withViewer(readerId, (tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "ambient_scene"))))).toHaveLength(0);
      await svc((tx) => tx.update(schema.stories).set({ status: "draft" }).where(eq(schema.stories.id, storyId)));
      session.userId = adminId;
    });

    it("a análise falhou (resposta inválida): UM trecho com o prompt antigo (parte 1 do texto), nada quebra", async () => {
      await mockAmbient({ fail: true });
      const gen = await (await import("@/lib/actions/ambient")).generateAmbient(storyId);
      if (!gen.ok) throw new Error("não gerou");
      const { out } = await drive(gen.jobId);
      expect(out).toEqual({ state: "done" });
      const [planStep] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, gen.jobId), eq(schema.generation_steps.kind, "ambient_plan"))));
      expect(planStep.result).toMatchObject({ fallback: true });
      const plan = await planOf();
      expect(plan.segments).toHaveLength(1);
      expect(plan.segments[0].label).toBe("Ambiente da história");
      expect(plan.segments[0].prompt).toContain("waves on a quiet beach at night"); // ambient_prompt da parte 1
      expect(await sceneAssets()).toHaveLength(1);
      await mockAmbient({ segments: 3, fail: false });
    }, 60_000);

    describe("falha no meio das faixas (uma fila da Venice morre)", () => {
      const mockAudio = (failQueue: number[]) => realFetch(`http://127.0.0.1:${MOCK_PORT}/__mock/audio`, { method: "POST", body: JSON.stringify({ failQueue }) });
      type Tr = { path?: string; dead?: boolean; queueId: string };
      const ambientStep = async (id: string) => (await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, id), eq(schema.generation_steps.kind, "ambient")))))[0];
      const costOf = async (id: string) => Number((await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id))))[0].cost_usd);
      const form = (id: string) => {
        const f = new FormData();
        f.append("job_id", id);
        return f;
      };
      const UNIT = 20 * 0.0023; // uma faixa de 20 s (mock/estimativa)

      it("falha na 2ª de 3 faixas: as prontas e pagas ficam, o custo gasto entra no job e o ambiente antigo continua; 'Tentar de novo' refaz SÓ a que falhou e a troca só acontece no fim", async () => {
        session.userId = adminId;
        await mockAmbient({ segments: 3, fail: false });
        const olds = await sceneAssets();
        const oldPlan = await planOf();
        const gen = await (await import("@/lib/actions/ambient")).generateAmbient(storyId);
        if (!gen.ok) throw new Error("não gerou");
        await mockAudio([2]);
        const queued0 = audioQueue.length;
        const first = await drive(gen.jobId);
        expect(first.out.state).toBe("failed");
        expect(audioQueue.length - queued0).toBe(3);

        // Estado depois da falha: 2 faixas salvas, 1 morta; nenhum arquivo apagado, nada trocado.
        const failed = await ambientStep(gen.jobId);
        expect(failed.status).toBe("failed");
        expect(failed.error).toBeTruthy();
        const res = failed.result as { tracks: Tr[]; queued: number; charged: number };
        expect(res.tracks).toHaveLength(3);
        const kept = res.tracks.filter((t) => t.path);
        const dead = res.tracks.filter((t) => t.dead);
        expect(kept).toHaveLength(2);
        expect(dead).toHaveLength(1);
        expect(dead[0].path).toBeUndefined();
        expect(res).toMatchObject({ queued: 3, charged: 3 });
        for (const t of kept) expect(await exists(t.path!)).toBe(true);
        // Custo: análise (0,004) + as 3 faixas já cobradas na Venice, mesmo com a falha.
        expect(await costOf(gen.jobId)).toBeCloseTo(0.004 + 3 * UNIT, 4);
        // Troca segura: o ambiente antigo segue intacto (banco, plano e arquivos).
        expect((await sceneAssets()).map((a) => a.id).sort()).toEqual(olds.map((a) => a.id).sort());
        expect((await planOf()).segments.map((x) => x.assetId)).toEqual(oldPlan.segments.map((x) => x.assetId));
        for (const o of olds) expect(await exists(o.path)).toBe(true);

        // Tentar de novo: reaproveita as 2 prontas, enfileira só a que falhou.
        await mockAudio([]);
        await (await import("@/lib/actions/generation")).retryGeneration(form(gen.jobId));
        const queued1 = audioQueue.length;
        const second = await drive(gen.jobId);
        expect(second.out).toEqual({ state: "done" });
        expect(audioQueue.length - queued1).toBe(1);
        const now = await sceneAssets();
        expect(now).toHaveLength(3);
        for (const t of kept) expect(now.some((a) => a.path === t.path), `faixa reaproveitada ${t.path}`).toBe(true);
        expect(now.some((a) => olds.some((o) => o.id === a.id))).toBe(false);
        for (const o of olds) expect(await exists(o.path)).toBe(false);
        for (const a of now) expect(await exists(a.path)).toBe(true);
        const plan = await planOf();
        expect(plan.segments).toHaveLength(3);
        expect(plan.segments.map((x) => x.assetId).sort()).toEqual(now.map((a) => a.id).sort());
        // Custo total: análise + 3 faixas + 1 refeita (a que falhou também foi cobrada); nada contado duas vezes.
        expect(await costOf(gen.jobId)).toBeCloseTo(0.004 + 4 * UNIT, 4);
        expect((await ambientStep(gen.jobId)).result).toMatchObject({ count: 3, queued: 4 });
      }, 60_000);

      it("falha e o passo é pulado: os arquivos já salvos são apagados (nenhum órfão) e o ambiente antigo fica como estava", async () => {
        await mockAmbient({ segments: 3, fail: false });
        const olds = await sceneAssets();
        const before = await rawKeys(`story-media/${storyId}/ambiente-`);
        const gen = await (await import("@/lib/actions/ambient")).generateAmbient(storyId);
        if (!gen.ok) throw new Error("não gerou");
        await mockAudio([1]);
        expect((await drive(gen.jobId)).out.state).toBe("failed");
        await mockAudio([]);
        const res = (await ambientStep(gen.jobId)).result as { tracks: Tr[] };
        const saved = res.tracks.flatMap((t) => (t.path ? [t.path] : []));
        expect(saved).toHaveLength(2);
        for (const p of saved) expect(await exists(p)).toBe(true);
        await (await import("@/lib/actions/generation")).skipFailedStep(form(gen.jobId));
        for (const p of saved) expect(await exists(p), `órfão ${p}`).toBe(false);
        expect((await rawKeys(`story-media/${storyId}/ambiente-`)).sort()).toEqual(before.sort());
        expect((await sceneAssets()).map((a) => a.id).sort()).toEqual(olds.map((a) => a.id).sort());
        for (const o of olds) expect(await exists(o.path)).toBe(true);
      }, 60_000);
    });

    it("job antigo só com o passo `ambient` (sem análise): faixa única como antes, e o plano por trecho sai para não misturar", async () => {
      const [job] = await svc((tx) =>
        tx
          .insert(schema.generation_jobs)
          .values({ story_id: storyId, created_by: adminId, theme: `Som ambiente antigo ${RUN}`, settings: { targetMinutes: 5, parts: 0, wordsPerPart: 0, intensity: "media", images: false, narration: false, ambient: true, ambientOnly: true, ambientPrompt: "Seamless loopable ambience, no voices, no lyrics, no music with singing. old single track" } })
          .returning({ id: schema.generation_jobs.id }),
      );
      await svc((tx) => tx.insert(schema.generation_steps).values({ job_id: job.id, position: 0, kind: "ambient" }));
      const olds = await sceneAssets();
      const { out } = await drive(job.id);
      expect(out).toEqual({ state: "done" });
      expect(await sceneAssets()).toHaveLength(0);
      for (const o of olds) expect(await exists(o.path)).toBe(false);
      const single = await svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "ambient"))));
      expect(single).toHaveLength(1);
      expect(single[0].path).toMatch(new RegExp(`^${storyId}/ambiente-[0-9a-f]{8}\\.mp3$`));
      expect(await exists(single[0].path)).toBe(true);
      const [content] = await svc((tx) => tx.select({ p: schema.story_contents.ambient_plan }).from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
      expect(content.p).toBeNull();
      expect(audioQueue.at(-1)!.prompt).toContain("old single track");
    }, 60_000);
  });

  it("a leitora grátis (RLS) não lê o texto completo nem os assets de uma história de rascunho gerada; o admin lê", async () => {
    expect(await db.withViewer(readerId, (tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)))).toHaveLength(0);
    expect(await db.withViewer(readerId, (tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.story_id, storyId)))).toHaveLength(0);
    expect(await db.withViewer(adminId, (tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)))).toHaveLength(1);
  });

  it("'Gerar mais imagens' (história publicada): estima, cria o job só de listen_images e o pipeline ACRESCENTA imagens do modo ouvir", async () => {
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
    expect(now.length).toBe(oldListen.length + (est.ok ? est.count : 0)); // acrescentadas
    for (const o of oldListen) expect(now.some((a) => a.id === o.id)).toBe(true); // as antigas ficam
    const has = async (path: string) => Boolean((await storage.storage("story-media").head(path)).data);
    for (const a of now) expect(await has(a.path)).toBe(true);
    // Depois de gerar, a estimativa conta TODAS (do texto + extras) e não pede mais nada (bug do "tem 3" com 4 salvas).
    const after = await listen.estimateListenImages(storyId);
    expect(after.ok && after.existing).toBe(est.ok ? est.existing + est.count : -1);
    expect(after.ok && after.count).toBe(0);
    const [stepDone] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, id), eq(schema.generation_steps.kind, "listen_images"))));
    expect(stepDone.result).toMatchObject({ count: est.ok ? est.count : -1, total: after.ok ? after.existing : -1 });
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id)));
    expect(Number(job.cost_usd)).toBeGreaterThan(0);
    // Texto e narração da história publicada não mudaram.
    const [story] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, storyId)));
    expect(story.status).toBe("published");
    if (txCheckAvailable) expect(heldTransactions).toEqual([]);
  }, 120_000);

  it("Seedream borrado/bloqueado/recusado: cai no Qwen Image 3 Pro Edit, registra o modelo e o custo soma as duas tentativas", async () => {
    const settings = { targetMinutes: 5, parts: 1, wordsPerPart: 750, intensity: "media" as const, images: true, narration: false, ambient: false, textModel: "mock", acts: ["missionario"] }; // 1 ato = 1 imagem íntima
    const intimateOf = async (id: string) => {
      const [step] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, id), eq(schema.generation_steps.kind, "intimate_image"))));
      const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id)));
      return { result: step.result as { models: string[]; fallbacks: number; images: { asset_id: string }[] }, cost: Number(job.cost_usd) };
    };
    await mockBlur("");
    const normal = await pipeline.createGenerationJob({ theme: `Qwen normal ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(normal.jobId)).out).toEqual({ state: "done" });
    const a = await intimateOf(normal.jobId);
    const seedream = a.result.models[0];
    expect(seedream).toMatch(/^seedream-v(5-5|4)-edit$/);
    expect(a.result).toMatchObject({ fallbacks: 0 });
    // imagens base desta edição: 2 avatares (+ 1 referência de pose, se o ato tiver): v5-5-edit = 2, v4-edit = 3 (hoje o v4-edit vence com 2 ou mais)
    const inputImages = seedream === "seedream-v5-5-edit" ? 2 : 3;
    const qwenCost = 0.05 + inputImages * 0.00345;

    await mockBlur(`blur@${seedream}:1`); // a edição no Seedream vem borrada: vai ao Qwen
    const blurred = await pipeline.createGenerationJob({ theme: `Seedream borrado ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(blurred.jobId)).out).toEqual({ state: "done" });
    const b = await intimateOf(blurred.jobId);
    expect(b.result).toMatchObject({ models: ["qwen-image-3-pro-edit"], fallbacks: 1, images: [{ fallbackReason: "blurred" }] });
    // custo: Seedream (a borrada também cobra) + Qwen → + o preço do Qwen
    expect(b.cost - a.cost).toBeCloseTo(qwenCost, 5);
    const [asset] = await svc((tx) => tx.select().from(schema.story_assets).where(eq(schema.story_assets.id, b.result.images[0].asset_id)));
    expect(asset.path).toMatch(/intima-.+\.png$/);

    await mockBlur(`block@${seedream}:1`); // imagem tarjada (x-venice-is-content-violation): cobrada, vai ao Qwen
    const blocked = await pipeline.createGenerationJob({ theme: `Seedream bloqueado ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(blocked.jobId)).out).toEqual({ state: "done" });
    const c = await intimateOf(blocked.jobId);
    expect(c.result).toMatchObject({ models: ["qwen-image-3-pro-edit"], fallbacks: 1, images: [{ fallbackReason: "blocked" }] });
    expect(c.cost - a.cost).toBeCloseTo(qwenCost, 5);

    await mockBlur("edit422:1"); // recusa de política (422, não cobrada): também cai no Qwen
    const refused = await pipeline.createGenerationJob({ theme: `Seedream recusado ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(refused.jobId)).out).toEqual({ state: "done" });
    expect((await intimateOf(refused.jobId)).result).toMatchObject({ models: ["qwen-image-3-pro-edit"], fallbacks: 1, images: [{ fallbackReason: "blocked" }] });

    await mockBlur(`error@${seedream}:1,error@qwen-image-3-pro-edit:1`); // os dois com erro: o passo falha
    const broken = await pipeline.createGenerationJob({ theme: `Seedream e Qwen com erro ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(broken.jobId)).out.state).toBe("failed");
    await mockBlur("");
  }, 180_000);

  it("participante com 19 anos: o avatar NÃO é usado (nenhuma edição), gera do zero no seedream-v5-5 com fallbackReason 'age'", async () => {
    const settings = { targetMinutes: 5, parts: 1, wordsPerPart: 750, intensity: "media" as const, images: true, narration: false, ambient: false, textModel: "mock", acts: ["missionario"] }; // 1 ato = 1 imagem íntima
    await mockBlur("");
    const editsBefore = veniceCalls.filter((c) => /\/image\/(multi-)?edit/.test(c)).length;
    const young = await pipeline.createGenerationJob({ theme: `Idade menor de 21 (idade19) ${RUN}`, context: "", userId: adminId, settings });
    expect((await drive(young.jobId)).out).toEqual({ state: "done" });
    expect(veniceCalls.filter((c) => /\/image\/(multi-)?edit/.test(c)).length).toBe(editsBefore); // nenhuma edição a partir do avatar
    const [step] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, young.jobId), eq(schema.generation_steps.kind, "intimate_image"))));
    const result = step.result as { models: string[]; fallbacks: number; images: { fallback: boolean; fallbackReason?: string }[] };
    expect(result).toMatchObject({ models: ["seedream-v5-5"], fallbacks: 1 });
    expect(result.images[0]).toMatchObject({ fallback: true, fallbackReason: "age" });
  }, 180_000);

  describe("modo ouvir: falha parcial não perde imagens prontas", () => {
    const listenAssets = () => svc((tx) => tx.select().from(schema.story_assets).where(and(eq(schema.story_assets.story_id, storyId), eq(schema.story_assets.kind, "listen_image"))));
    /** Nenhum arquivo `ouvir-*` no Storage sem linha em story_assets (e vice-versa). */
    const expectNoOrphans = async () => {
      const keys = (await rawKeys(`story-media/${storyId}/ouvir-`)).map((k) => k.replace(/^story-media\//, "")).sort();
      const paths = (await listenAssets()).map((a) => a.path).sort();
      expect(keys).toEqual(paths);
    };
    /** Sobe a narração para faltarem ~4 imagens (as do modo ouvir agora se somam às existentes). */
    const needMore = async () => {
      const est = await listen.estimateListenImages(storyId);
      const total = est.ok ? est.existing : 0;
      await svc((tx) => tx.update(schema.stories).set({ narration_seconds: (total + 4) * 60 }).where(eq(schema.stories.id, storyId)));
    };
    /**
     * Gera as imagens do modo ouvir com falha depois da 1ª (a cena íntima já tem uma imagem por ato, então as extras são
     * todas de cena: a 1ª sai, as outras vêm borradas duas vezes) até o passo falhar.
     */
    const failListenJob = async () => {
      await needMore();
      await mockBlur("sceneok:1");
      const started = await listen.generateListenImages(storyId);
      expect(started.ok).toBe(true);
      const id = started.ok ? started.jobId : "";
      const { out } = await drive(id);
      expect(out.state).toBe("failed");
      const [step] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, id), eq(schema.generation_steps.kind, "listen_images"))));
      expect(step.status).toBe("failed");
      const result = step.result as { moments: unknown[]; generated: Record<string, string> };
      return { id, step, result, message: out.message ?? "" };
    };

    it("a falha deixa o progresso no passo e diz 'geradas X de N, falhou Y' sem jargão", async () => {
      const { result, message } = await failListenJob();
      const done = Object.keys(result.generated).length;
      expect(done).toBeGreaterThan(0);
      expect(done).toBeLessThan(result.moments.length);
      // falham as íntimas que estavam em andamento juntas (concorrência 3): "1 falhou" ou "N falharam"
      expect(message).toMatch(new RegExp(`^Geradas ${done} de ${result.moments.length} imagens do modo ouvir; (1 falhou|[2-9] falharam)\\. A Venice borrou a imagem duas vezes\\.$`));
      expect(message).not.toMatch(/seedream|qwen|flux|modelo|422|http|venice respondeu/i);
      for (const path of Object.values(result.generated)) expect((await storage.storage("story-media").head(path)).data).toBeTruthy();
      // nada gravado no banco ainda: as imagens antigas do modo ouvir seguem iguais (as novas só viram linha em "Salvar e continuar")
    }, 120_000);

    it("'Salvar e continuar' grava só as prontas, mantém as antigas, conclui o passo e a geração termina", async () => {
      await mockBlur("");
      const olds = await listenAssets();
      expect(olds.length).toBeGreaterThan(0);
      const { id, step, result } = await (async () => {
        // a falha do teste anterior ainda está aberta: reaproveita o job (generateListenImages devolve o mesmo)
        const running = await svc((tx) => tx.select().from(schema.generation_jobs).where(and(eq(schema.generation_jobs.story_id, storyId), eq(schema.generation_jobs.status, "failed"))));
        const job = running.find((j) => (j.settings as { listenImagesOnly?: boolean }).listenImagesOnly)!;
        const [st] = await svc((tx) => tx.select().from(schema.generation_steps).where(and(eq(schema.generation_steps.job_id, job.id), eq(schema.generation_steps.kind, "listen_images"))));
        return { id: job.id, step: st, result: st.result as { moments: unknown[]; generated: Record<string, string> } };
      })();
      const ready = Object.keys(result.generated).length;

      await generation.saveAndContinueListenImages(form({ job_id: id, step_id: step.id }));

      const [after] = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.id, step.id)));
      expect(after.status).toBe("done");
      expect(after.error).toBeNull();
      expect(after.result).toMatchObject({ count: ready, failed: result.moments.length - ready, partial: true });
      const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id)));
      expect(job.status).toBe("running");
      expect(job.error).toBeNull();

      const now = await listenAssets();
      expect(now.length).toBe(olds.length + ready); // as antigas ficam e as prontas entram
      for (const o of olds) expect(now.some((a) => a.id === o.id)).toBe(true);
      for (const path of Object.values(result.generated)) expect(now.some((a) => a.path === path)).toBe(true);
      const [content] = await svc((tx) => tx.select().from(schema.story_contents).where(eq(schema.story_contents.story_id, storyId)));
      const plan = content.listen_plan as { images: { assetId: string; paragraph: number }[] };
      expect(plan.images.map((i) => i.assetId).sort()).toEqual(now.map((a) => a.id).sort());
      expect(plan.images.every((i, k, arr) => k === 0 || arr[k - 1].paragraph <= i.paragraph)).toBe(true);
      await expectNoOrphans();

      // chamar de novo não duplica nada (o passo já não está falho)
      await generation.saveAndContinueListenImages(form({ job_id: id }));
      expect((await listenAssets()).length).toBe(now.length);

      expect((await drive(id)).out).toEqual({ state: "done" });
    }, 120_000);

    it("'Pular' o passo com imagens prontas salva as prontas antes de pular (nada vira arquivo órfão)", async () => {
      const olds = await listenAssets();
      const { id, step, result } = await failListenJob();
      const ready = Object.keys(result.generated).length;
      expect(ready).toBeGreaterThan(0);

      await mockBlur("");
      await generation.skipFailedStep(form({ job_id: id }));

      const [after] = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.id, step.id)));
      expect(after.status).toBe("skipped");
      expect(after.result).toMatchObject({ count: ready, failed: result.moments.length - ready });
      const now = await listenAssets();
      expect(now.length).toBe(olds.length + ready);
      for (const path of Object.values(result.generated)) expect(now.some((a) => a.path === path)).toBe(true);
      await expectNoOrphans();
      const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, id)));
      expect(job.status).toBe("running");
      expect((await drive(id)).out).toEqual({ state: "done" });
    }, 120_000);

    it("'Tentar de novo' continua do que já estava pronto e, com tudo gerado, acrescenta às antigas", async () => {
      const olds = await listenAssets();
      const { id, result } = await failListenJob();
      const ready = Object.keys(result.generated).length;
      const callsBefore = veniceCalls.filter((c) => c === "/image/generate" || c.startsWith("/image/edit") || c.startsWith("/image/multi-edit")).length;

      await mockBlur("");
      await generation.retryGeneration(form({ job_id: id }));
      expect((await drive(id)).out).toEqual({ state: "done" });
      const calls = veniceCalls.filter((c) => c === "/image/generate" || c.startsWith("/image/edit") || c.startsWith("/image/multi-edit")).length - callsBefore;
      expect(calls).toBe(result.moments.length - ready); // só as que faltavam (nada pago de novo)
      const now = await listenAssets();
      expect(now.length).toBe(olds.length + result.moments.length);
      for (const o of olds) expect(now.some((a) => a.id === o.id)).toBe(true); // as antigas ficam
      await expectNoOrphans();
    }, 120_000);
  });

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

describe("traduções: texto e narração por idioma (Venice falsa)", () => {
  let tStory = "";
  const mockTranslate = async (mismatch: string) => {
    const r = await realFetch(`http://127.0.0.1:${MOCK_PORT}/__mock/translate`, { method: "POST", body: JSON.stringify({ mismatch }) });
    expect(r.status).toBe(200);
  };
  const body = async (lang?: string) =>
    lang
      ? (await svc((tx) => tx.select({ b: schema.story_translation_contents.body }).from(schema.story_translation_contents).where(and(eq(schema.story_translation_contents.story_id, tStory), eq(schema.story_translation_contents.language, lang)))))[0]?.b
      : (await svc((tx) => tx.select({ b: schema.story_contents.body }).from(schema.story_contents).where(eq(schema.story_contents.story_id, tStory))))[0]?.b;
  const trow = async (lang: string) =>
    (await svc((tx) => tx.select().from(schema.story_translations).where(and(eq(schema.story_translations.story_id, tStory), eq(schema.story_translations.language, lang)))))[0];

  it("a geração com translate_to: texto original, narração original e só depois traduz e narra o inglês, com o idioma certo no TTS", async () => {
    session.userId = adminId;
    await mockTranslate("");
    const created = await pipeline.createGenerationJob({
      theme: `Tradução ponta a ponta ${RUN}`,
      context: "",
      userId: adminId,
      settings: { targetMinutes: 5, parts: 1, wordsPerPart: 750, intensity: "media", images: false, narration: true, ambient: false, textModel: "mock", language: "pt-BR", translateTo: ["en"], translateNarration: true },
    });
    tStory = created.storyId;
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, created.jobId)).orderBy(schema.generation_steps.position));
    const kinds = steps.map((s) => `${s.kind}${s.language ? `:${s.language}` : ""}`);
    expect(kinds.slice(-4)).toEqual(["narration", "translate_text:en", "translate_meta:en", "narration:en"]);
    const [story0] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, tStory)));
    expect(story0.original_language).toBe("pt-BR");

    const before = speechCalls.length;
    const { out } = await drive(created.jobId);
    expect(out).toEqual({ state: "done" });
    const calls = speechCalls.slice(before);
    expect(calls.some((c) => c.language === "pt-BR")).toBe(true);
    expect(calls.some((c) => c.language === "en")).toBe(true);
    // as vozes são as mesmas nos dois idiomas (mesmo elenco)
    expect(new Set(calls.filter((c) => c.language === "en").map((c) => c.voice))).toEqual(new Set(calls.filter((c) => c.language === "pt-BR").map((c) => c.voice).filter((v) => calls.some((c) => c.language === "en" && c.voice === v))));

    const original = await body();
    const en = await body("en");
    const { checkTranslationAlignment } = await import("@/lib/story-text");
    expect(checkTranslationAlignment(original!, en!)).toEqual({ ok: true });
    expect(en).toMatch(/^\[|\n\[/); // o mock prefixa cada parágrafo com o idioma de destino
    const row = await trow("en");
    const { createHash } = await import("node:crypto");
    expect(row).toMatchObject({ text_ready: true, source_hash: createHash("md5").update(original!).digest("hex") });
    expect(row.word_count).toBeGreaterThan(50);
    expect(row.title).toMatch(/^\[/);
    expect(row.narration_path).toMatch(new RegExp(`^${tStory}/en/narracao-`));
    expect(row.narration_seconds).toBeGreaterThan(3);
    const seconds = (await svc((tx) => tx.select().from(schema.story_translation_contents).where(and(eq(schema.story_translation_contents.story_id, tStory), eq(schema.story_translation_contents.language, "en")))))[0].paragraph_seconds as number[] | null;
    expect(Array.isArray(seconds)).toBe(true);
    // o original não mudou: título, narração original e o texto continuam os mesmos
    const [story1] = await svc((tx) => tx.select().from(schema.stories).where(eq(schema.stories.id, tStory)));
    expect(story1.narration_path).toMatch(new RegExp(`^${tStory}/narracao-`));
    expect(story1.title).not.toMatch(/^\[/);
    expect((await storage.storage("story-media").head(row.narration_path!)).data).toBeTruthy();
    if (txCheckAvailable) expect(heldTransactions).toEqual([]);
  }, 180_000);

  it("estimateTranslations mostra o custo por idioma; generateTranslations exige a confirmação do valor e recusa idioma inválido", async () => {
    const est = await translations.estimateTranslations(tStory, ["es", "fr"], { text: true, narration: true });
    expect(est.ok).toBe(true);
    if (!est.ok) return;
    expect(est.estimate.perLanguage.map((l) => l.language)).toEqual(["es", "fr"]);
    expect(est.estimate.totalUsd).toBeGreaterThan(0);
    expect(est.estimate.perLanguage[0].narrationUsd).toBeGreaterThan(0);

    const wrong = await translations.generateTranslations(tStory, ["es", "fr"], { text: true, narration: true, confirmedCostUsd: 0 });
    expect(wrong).toMatchObject({ ok: false });
    expect(!wrong.ok && wrong.error).toMatch(/custo mudou/);
    expect(await translations.generateTranslations(tStory, ["pt-BR"], { text: true, narration: false, confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/idioma original/) });
    expect(await translations.generateTranslations(tStory, ["xx"], { text: true, narration: false, confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/desconhecido/) });
    expect(await translations.estimateTranslations(tStory, ["es"], { text: false, narration: false })).toMatchObject({ ok: false });
    // narração sem texto traduzido no idioma: recusa com o motivo
    const onlyNarr = await translations.estimateTranslations(tStory, ["es"], { text: false, narration: true });
    expect(onlyNarr.ok).toBe(true);
    const refused = await translations.generateTranslations(tStory, ["es"], { text: false, narration: true, confirmedCostUsd: onlyNarr.ok ? onlyNarr.estimate.totalUsd : 0 });
    expect(refused).toMatchObject({ ok: false, error: expect.stringMatching(/Falta o texto traduzido/) });
    // leitora comum não gera
    session.userId = readerId;
    await expect(translations.estimateTranslations(tStory, ["es"], { text: true, narration: false })).rejects.toThrow();
    session.userId = adminId;
  });

  it("só texto (es) com a IA errando a contagem na 1ª tentativa: refaz o trecho, grava e soma o custo das duas chamadas", async () => {
    await mockTranslate("1");
    const est = await translations.estimateTranslations(tStory, ["es"], { text: true, narration: false });
    const total = est.ok ? est.estimate.totalUsd : -1;
    const started = await translations.generateTranslations(tStory, ["es"], { text: true, narration: false, confirmedCostUsd: total });
    expect(started.ok).toBe(true);
    const jobId = started.ok ? started.jobId : "";
    // mesmo pedido de novo (job em andamento): devolve o mesmo
    const again = await translations.generateTranslations(tStory, ["es"], { text: true, narration: false, confirmedCostUsd: total });
    expect(again).toMatchObject({ ok: true, jobId, reused: true });
    const [job0] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    expect(job0.settings).toMatchObject({ translationOnly: true, translateTo: ["es"], narration: false });
    const { out } = await drive(jobId);
    expect(out).toEqual({ state: "done" });
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, jobId)).orderBy(schema.generation_steps.position));
    expect(steps.map((s) => s.kind)).toEqual(["translate_text", "translate_meta"]);
    expect(steps[0].result).toMatchObject({ language: "es", retries: 1 });
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, jobId)));
    expect(Number(job.cost_usd)).toBeGreaterThan(0.0089); // 2 chamadas de texto + metadados
    expect((await trow("es")).text_ready).toBe(true);
    expect((await trow("es")).narration_path).toBeNull();
    await mockTranslate("");
  }, 120_000);

  it("a IA insiste na contagem errada: o passo falha com mensagem clara, o custo entra no job e nada é gravado", async () => {
    await mockTranslate("always");
    const est = await translations.estimateTranslations(tStory, ["fr"], { text: true, narration: false });
    const started = await translations.generateTranslations(tStory, ["fr"], { text: true, narration: false, confirmedCostUsd: est.ok ? est.estimate.totalUsd : -1 });
    expect(started.ok).toBe(true);
    const { out } = await drive(started.ok ? started.jobId : "");
    expect(out.state).toBe("failed");
    expect(out.message).toMatch(/mesmos parágrafos.*esperava \d+, veio \d+/);
    const [job] = await svc((tx) => tx.select().from(schema.generation_jobs).where(eq(schema.generation_jobs.id, started.ok ? started.jobId : "")));
    expect(Number(job.cost_usd)).toBeGreaterThan(0.007); // as duas tentativas foram pagas
    expect(await trow("fr")).toBeUndefined();
    await mockTranslate("");
  }, 120_000);

  it("só narração (es) de um texto já traduzido: narra no idioma, sem traduzir de novo, e guarda o arquivo na pasta do idioma", async () => {
    const before = speechCalls.length;
    const est = await translations.estimateTranslations(tStory, ["es"], { text: false, narration: true });
    const started = await translations.generateTranslations(tStory, ["es"], { text: false, narration: true, confirmedCostUsd: est.ok ? est.estimate.totalUsd : -1 });
    expect(started.ok).toBe(true);
    const jobId = started.ok ? started.jobId : "";
    const { out } = await drive(jobId);
    expect(out).toEqual({ state: "done" });
    const steps = await svc((tx) => tx.select().from(schema.generation_steps).where(eq(schema.generation_steps.job_id, jobId)));
    expect(steps.map((s) => s.kind)).toEqual(["narration"]);
    expect(speechCalls.slice(before).every((c) => c.language === "es")).toBe(true);
    const row = await trow("es");
    expect(row.narration_path).toMatch(new RegExp(`^${tStory}/es/narracao-`));
    // renarrar troca o arquivo e apaga o antigo
    const old = row.narration_path!;
    const again = await translations.generateTranslations(tStory, ["es"], { text: false, narration: true, confirmedCostUsd: est.ok ? est.estimate.totalUsd : -1 });
    expect(again.ok).toBe(true);
    expect((await drive(again.ok ? again.jobId : "")).out).toEqual({ state: "done" });
    const fresh = await trow("es");
    expect(fresh.narration_path).not.toBe(old);
    expect((await storage.storage("story-media").head(old)).data).toBeFalsy();
    expect((await storage.storage("story-media").head(fresh.narration_path!)).data).toBeTruthy();
  }, 120_000);

  it("saveTranslationText: recusa texto desalinhado (com o motivo) e aceita o alinhado, atualizando source_hash e devolvendo a amostra", async () => {
    const original = (await body())!;
    const bad = await translations.saveTranslationText(tStory, "es", "Um parágrafo só.");
    expect(bad).toMatchObject({ ok: false, error: expect.stringMatching(/mesmos blocos/) });
    const { translatableParagraphs, rebuildTranslatedBody } = await import("@/lib/story-text");
    const mine = rebuildTranslatedBody(original, translatableParagraphs(original).map((p, i) => `Párrafo ${i + 1} editado a mano.`))!;
    await svc((tx) => tx.update(schema.story_translations).set({ source_hash: "velho" }).where(and(eq(schema.story_translations.story_id, tStory), eq(schema.story_translations.language, "es"))));
    const ok = await translations.saveTranslationText(tStory, "es", mine);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.words).toBeGreaterThan(5);
      expect(ok.sample).toMatch(/Párrafo 1/);
      expect(ok.sample.length).toBeLessThanOrEqual(mine.length);
    }
    const { createHash } = await import("node:crypto");
    expect((await trow("es")).source_hash).toBe(createHash("md5").update(original).digest("hex"));
    expect(await body("es")).toBe(mine);
    // o idioma original não aceita tradução
    expect(await translations.saveTranslationText(tStory, "pt-BR", mine)).toMatchObject({ ok: false });
  });

  it("saveTranslationMeta exige o título e grava os campos; removeTranslation apaga texto, narração e o arquivo", async () => {
    expect(await translations.saveTranslationMeta(tStory, "es", { title: " " })).toMatchObject({ ok: false });
    expect(await translations.saveTranslationMeta(tStory, "es", { title: "Marea de Paraty", tagline: "Un reencuentro", synopsis: "Dos adultos.", coverAlt: "Portada" })).toEqual({ ok: true });
    expect(await trow("es")).toMatchObject({ title: "Marea de Paraty", tagline: "Un reencuentro", cover_alt: "Portada" });

    const row = await trow("es");
    expect(row.narration_path).toBeTruthy();
    // só a narração
    const narrOnly = await translations.removeTranslation(tStory, "es", { narrationOnly: true });
    expect(narrOnly).toMatchObject({ ok: true, removedNarration: true });
    expect((await trow("es")).narration_path).toBeNull();
    expect((await trow("es")).text_ready).toBe(true);
    expect((await storage.storage("story-media").head(row.narration_path!)).data).toBeFalsy();
    // tudo
    const enRow = await trow("en");
    expect(await translations.removeTranslation(tStory, "en")).toMatchObject({ ok: true, removedNarration: true });
    expect(await trow("en")).toBeUndefined();
    expect(await body("en")).toBeUndefined();
    expect((await storage.storage("story-media").head(enRow.narration_path!)).data).toBeFalsy();
    expect(await translations.removeTranslation(tStory, "en")).toMatchObject({ ok: false });
  });

  it("taxonomia: 'Traduzir com IA' exige a confirmação do custo, grava, pula o que já existe e a edição manual valida os campos", async () => {
    const [cat] = await svc((tx) => tx.insert(schema.categories).values({ slug: `itest-pipe-${RUN}-trad`, name: "Reencontros", description: "Amores que voltam", published: true }).returning({ id: schema.categories.id }));
    const est = await translations.estimateTaxonomyTranslation("category", cat.id, ["en", "es"]);
    expect(est.ok && est.perLanguage.map((l) => l.language)).toEqual(["en", "es"]);
    const total = est.ok ? est.totalUsd : -1;
    expect(await translations.translateTaxonomy("category", cat.id, ["en", "es"], { confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: expect.stringMatching(/custo mudou/) });
    expect(await translations.translateTaxonomy("category", cat.id, ["pt-BR"], { confirmedCostUsd: 0 })).toMatchObject({ ok: false });
    const done = await translations.translateTaxonomy("category", cat.id, ["en", "es"], { confirmedCostUsd: total });
    expect(done.ok).toBe(true);
    const rows = await svc((tx) => tx.select().from(schema.category_translations).where(eq(schema.category_translations.category_id, cat.id)));
    expect(rows.map((r) => r.language).sort()).toEqual(["en", "es"]);
    expect(rows[0].name).toMatch(/^\[/);
    expect(rows[0].cover_alt).toBeNull(); // campo vazio no original fica vazio
    // de novo sem overwrite: pula
    const skip = await translations.translateTaxonomy("category", cat.id, ["en"], { confirmedCostUsd: translateCost(1) });
    expect(skip).toMatchObject({ ok: true, skipped: ["en"], translated: [] });
    // manual
    expect(await translations.saveTaxonomyTranslation("category", cat.id, "en", { name: " ", description: "x" })).toMatchObject({ ok: false });
    expect(await translations.saveTaxonomyTranslation("category", cat.id, "en", { name: "Reunions", bogus: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/Campo inválido/) });
    expect(await translations.saveTaxonomyTranslation("category", cat.id, "en", { name: "Reunions", description: "Loves that return" })).toEqual({ ok: true });
    expect((await svc((tx) => tx.select().from(schema.category_translations).where(and(eq(schema.category_translations.category_id, cat.id), eq(schema.category_translations.language, "en")))))[0]).toMatchObject({ name: "Reunions", description: "Loves that return" });
    expect(await translations.removeTaxonomyTranslationAction("category", cat.id, "es")).toEqual({ ok: true });
    expect(await translations.removeTaxonomyTranslationAction("category", cat.id, "es")).toMatchObject({ ok: false });
  }, 60_000);
});

/** Custo de traduzir campos curtos para `n` idiomas (mesma conta da action; US$ 0,002 por idioma). */
const translateCost = (n: number) => 0.002 * n;
