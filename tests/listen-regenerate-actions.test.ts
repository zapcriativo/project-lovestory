import { beforeEach, describe, expect, it, vi } from "vitest";

// Ações "Refazer imagem" e "Refazer todas as imagens": validação de entrada, confirmação de custo, reaproveitar/recusar job em
// andamento e o contrato de retorno. O pipeline, o banco e a Venice são simulados (a geração em si: image-regen-render.test.ts).

const mocks = vi.hoisted(() => ({
  venice: true,
  info: null as unknown,
  created: [] as { storyId: string; userId: string; instruction: string }[],
  createError: null as null | Error,
  one: [] as { storyId: string; assetId: string; instruction: string }[],
  oneResult: { ok: true, path: "s/ouvir-new.webp", model: "seedream-v5-5", costUsd: 0.0255, described: false } as unknown,
  storyExists: true,
  urls: new Map<string, string>(),
  revalidated: [] as string[],
}));

vi.mock("@/lib/data", () => ({ requireAdmin: async () => ({ id: "admin-1" }) }));
vi.mock("@/lib/db/client", () => ({
  viewerDb: () => async (fn: (tx: unknown) => unknown) =>
    fn({ select: () => ({ from: () => ({ where: () => ({ limit: async () => (mocks.storyExists ? [{ id: "x", slug: "historia-x" }] : []) }) }) }) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => mocks.revalidated.push(p) }));
vi.mock("@/lib/story-media", () => ({ signStoryMediaFor: async () => mocks.urls }));
vi.mock("@/lib/venice/client", () => ({ veniceEnabled: () => mocks.venice }));
vi.mock("@/lib/ai/pipeline", () => {
  class ListenImagesBusyError extends Error {
    constructor(readonly jobId: string) {
      super("Já existe uma geração de imagens em andamento nesta história. Espere terminar (ou cancele) antes de refazer as imagens.");
    }
  }
  return {
    ListenImagesBusyError,
    regenerateImagesInfo: async () => mocks.info,
    createRegenerateImagesJob: async (input: { storyId: string; userId: string; instruction: string }) => {
      mocks.created.push(input);
      if (mocks.createError) throw mocks.createError;
      return { jobId: "job-new", reused: false };
    },
    regenerateOneImage: async (input: { storyId: string; assetId: string; instruction: string }) => {
      mocks.one.push(input);
      return mocks.oneResult;
    },
  };
});

import { estimateRegenerateListenImages, regenerateAllListenImages, regenerateListenImage } from "@/lib/actions/listen-regenerate";

const STORY = "a1111111-1111-4111-8111-111111111111";
const ASSET = "b2222222-2222-4222-8222-222222222222";
const info = (over: Record<string, unknown> = {}) => ({
  count: 4,
  sceneCount: 3,
  intimateCount: 1,
  withoutTrace: 2,
  sceneUsd: 0.0255,
  intimateUsd: 0.05,
  describeUsd: 0.01,
  totalUsd: 0.1365,
  images: [{ assetId: ASSET, kind: "listen_image", intimate: false, paragraph: 3, needsDescription: true, unitUsd: 0.0355 }],
  running: null,
  ...over,
});

beforeEach(() => {
  mocks.venice = true;
  mocks.info = info();
  mocks.created.length = 0;
  mocks.createError = null;
  mocks.one.length = 0;
  mocks.oneResult = { ok: true, path: "s/ouvir-new.webp", model: "seedream-v5-5", costUsd: 0.0255, described: false };
  mocks.storyExists = true;
  mocks.urls = new Map([["s/ouvir-new.webp", "https://signed/new"]]);
  mocks.revalidated.length = 0;
});

describe("regenerateListenImage", () => {
  it("refaz a imagem e devolve a URL assinada nova (o assetId não muda), com custo; instrução vazia vira nenhuma", async () => {
    const r = await regenerateListenImage(STORY, ASSET);
    expect(r).toEqual({ ok: true, url: "https://signed/new", costUsd: 0.0255, described: false });
    expect(mocks.one).toEqual([{ storyId: STORY, assetId: ASSET, userId: "admin-1", instruction: "" }]);
    expect(mocks.revalidated).toContain(`/admin/historias/${STORY}`);
  });
  it("a instrução opcional é validada e limpa antes de ir ao pipeline", async () => {
    await regenerateListenImage(STORY, ASSET, "  mais   luz quente ");
    expect(mocks.one[0].instruction).toBe("mais luz quente");
    for (const bad of ["x".repeat(501), "ela parece ter 17 anos", "cena com violência"]) {
      mocks.one.length = 0;
      const r = await regenerateListenImage(STORY, ASSET, bad);
      expect(r.ok, bad).toBe(false);
      expect(mocks.one, bad).toHaveLength(0); // nada de Venice com instrução recusada
    }
  });
  it("recusa ids inválidos e Venice desativada; o erro do pipeline sobe em pt-BR, com o job em andamento", async () => {
    expect(await regenerateListenImage("nao-e-uuid", ASSET)).toEqual({ ok: false, error: "Imagem inválida." });
    expect(await regenerateListenImage(STORY, "x")).toEqual({ ok: false, error: "Imagem inválida." });
    mocks.venice = false;
    expect(await regenerateListenImage(STORY, ASSET)).toMatchObject({ ok: false, error: expect.stringMatching(/VENICE_API_KEY/) });
    mocks.venice = true;
    mocks.oneResult = { ok: false, error: "Já existe uma geração de imagens em andamento nesta história.", busyJobId: "job-1" };
    expect(await regenerateListenImage(STORY, ASSET)).toEqual({ ok: false, error: "Já existe uma geração de imagens em andamento nesta história.", runningJobId: "job-1" });
    mocks.oneResult = { ok: false, error: "A moderação da Venice bloqueou a imagem. Tente de novo ou reescreva a instrução." };
    const blocked = await regenerateListenImage(STORY, ASSET);
    expect(blocked).toMatchObject({ ok: false, error: expect.stringMatching(/moderação/) });
    expect(blocked).not.toHaveProperty("runningJobId");
  });
  it("imagem salva mas sem link: avisa para atualizar", async () => {
    mocks.urls = new Map();
    expect(await regenerateListenImage(STORY, ASSET)).toMatchObject({ ok: false, error: expect.stringMatching(/Atualize a página/) });
  });
});

describe("estimateRegenerateListenImages", () => {
  it("devolve contagens, custo por tipo, custo por imagem e o total que a confirmação exige", async () => {
    const r = await estimateRegenerateListenImages(STORY);
    expect(r).toMatchObject({ ok: true, count: 4, sceneCount: 3, intimateCount: 1, sceneUsd: 0.0255, intimateUsd: 0.05, totalUsd: 0.1365, perImageUsd: 0.0341, runningJobId: null, runningRegenerate: false });
    expect(r.ok && r.images[0]).toMatchObject({ assetId: ASSET, unitUsd: 0.0355, needsDescription: true });
  });
  it("diz se há geração de imagens em andamento (e se é de refazer)", async () => {
    mocks.info = info({ running: { id: "job-9", regenerate: true } });
    expect(await estimateRegenerateListenImages(STORY)).toMatchObject({ ok: true, runningJobId: "job-9", runningRegenerate: true });
  });
  it("história sem imagens: count 0 (a tela esconde o botão); inválida ou inexistente: erro", async () => {
    mocks.info = info({ count: 0, sceneCount: 0, intimateCount: 0, totalUsd: 0, images: [] });
    expect(await estimateRegenerateListenImages(STORY)).toMatchObject({ ok: true, count: 0, perImageUsd: 0, totalUsd: 0 });
    expect(await estimateRegenerateListenImages("x")).toEqual({ ok: false, error: "História inválida." });
    mocks.storyExists = false;
    expect(await estimateRegenerateListenImages(STORY)).toEqual({ ok: false, error: "História não encontrada." });
  });
});

describe("regenerateAllListenImages", () => {
  it("com o custo confirmado cria o job e devolve o jobId (instrução vazia = nenhuma)", async () => {
    const r = await regenerateAllListenImages(STORY, "", 0.1365);
    expect(r).toEqual({ ok: true, jobId: "job-new", reused: false, estimatedCostUsd: 0.1365 });
    expect(mocks.created).toEqual([{ storyId: STORY, userId: "admin-1", instruction: "" }]);
    expect(mocks.revalidated).toContain(`/admin/historias/${STORY}`);
    await regenerateAllListenImages(STORY, " deixe tudo mais claro ", 0.1365);
    expect(mocks.created[1].instruction).toBe("deixe tudo mais claro");
  });
  it("só cria se o custo confirmado bate com o recálculo (tolerância de arredondamento); senão recusa e diz o novo valor", async () => {
    const wrong = await regenerateAllListenImages(STORY, "", 0.05);
    expect(wrong).toEqual({ ok: false, error: "O custo mudou: agora é US$ 0.14. Confira e confirme de novo." });
    expect(await regenerateAllListenImages(STORY, "", 0.1368)).toMatchObject({ ok: true }); // dentro de 0,0005
    mocks.created.length = 0;
    expect(await regenerateAllListenImages(STORY, "", 0.137)).toMatchObject({ ok: false });
    expect(mocks.created).toHaveLength(0);
  });
  it("custo ausente, negativo ou não numérico: pede a confirmação", async () => {
    for (const bad of [undefined, -1, Number.NaN, "1" as unknown as number, Number.POSITIVE_INFINITY]) {
      expect(await regenerateAllListenImages(STORY, "", bad as number), String(bad)).toEqual({ ok: false, error: "Confirme o custo antes de refazer as imagens." });
    }
    expect(mocks.created).toHaveLength(0);
  });
  it("instrução recusada, história inválida/inexistente, sem imagens e Venice desativada: nada é criado", async () => {
    expect(await regenerateAllListenImages(STORY, "uma menor de idade", 0.1365)).toMatchObject({ ok: false });
    expect(await regenerateAllListenImages("x", "", 0.1365)).toEqual({ ok: false, error: "História inválida." });
    mocks.storyExists = false;
    expect(await regenerateAllListenImages(STORY, "", 0.1365)).toEqual({ ok: false, error: "História não encontrada." });
    mocks.storyExists = true;
    mocks.info = info({ count: 0, totalUsd: 0, images: [] });
    expect(await regenerateAllListenImages(STORY, "", 0)).toEqual({ ok: false, error: "Esta história ainda não tem imagens para refazer." });
    mocks.venice = false;
    expect(await regenerateAllListenImages(STORY, "", 0.1365)).toMatchObject({ ok: false, error: expect.stringMatching(/VENICE_API_KEY/) });
    expect(mocks.created).toHaveLength(0);
  });
  it("não permite dois jobs de imagens: refazer já em andamento devolve o mesmo job; 'gerar mais' em andamento recusa", async () => {
    mocks.info = info({ running: { id: "job-regen", regenerate: true } });
    expect(await regenerateAllListenImages(STORY, "", 0.1365)).toEqual({ ok: true, jobId: "job-regen", reused: true, estimatedCostUsd: 0.1365 });
    mocks.info = info({ running: { id: "job-more", regenerate: false } });
    const busy = await regenerateAllListenImages(STORY, "", 0.1365);
    expect(busy).toMatchObject({ ok: false, runningJobId: "job-more", error: expect.stringMatching(/em andamento/) });
    expect(mocks.created).toHaveLength(0);
  });
  it("corrida: o job aparece entre a conferência e a criação → recusa com o job, sem estourar", async () => {
    const { ListenImagesBusyError } = await import("@/lib/ai/pipeline");
    mocks.createError = new ListenImagesBusyError("job-race");
    expect(await regenerateAllListenImages(STORY, "", 0.1365)).toMatchObject({ ok: false, runningJobId: "job-race" });
    mocks.createError = new Error("select * from generation_jobs where ... params: 1,2");
    const generic = await regenerateAllListenImages(STORY, "", 0.1365);
    expect(generic).toEqual({ ok: false, error: "Não foi possível iniciar a geração das imagens." }); // erro técnico não vaza
  });
});
