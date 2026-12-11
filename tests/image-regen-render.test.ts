import { beforeEach, describe, expect, it, vi } from "vitest";

// Refazer imagem: o que `renderRecipe` pede à geração (mesmo caminho da geração original), a troca do arquivo
// (`swapAssetFile`: o assetId fica, o arquivo antigo só sai depois do novo estar gravado) e a descrição das imagens sem
// rastro (`describeRegenRecipes`). A Venice, o Storage e o banco são simulados.

const spy = vi.hoisted(() => ({
  scene: [] as { prompt: string; opts: Record<string, unknown> }[],
  intimate: [] as Record<string, unknown>[],
  chat: [] as unknown[],
  chatAnswer: "" as string,
  uploads: [] as string[],
  removed: [] as string[],
  uploadError: false,
}));

vi.mock("@/lib/ai/scene-image", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/scene-image")>();
  return {
    ...real,
    generateSceneImage: async (prompt: string, opts: Record<string, unknown>) => {
      spy.scene.push({ prompt, opts });
      return { image: { base64: "AAAA", mime: "image/webp" }, model: "seedream-v5-5", fallback: false, costUsd: 0.0255 };
    },
  };
});
vi.mock("@/lib/ai/intimate-image", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/intimate-image")>();
  return {
    ...real,
    generateIntimateImage: async (req: Record<string, unknown>) => {
      spy.intimate.push(req);
      return { image: { base64: "BBBB", mime: "image/webp" }, model: "seedream-v5-5-edit", mode: "edit", fallback: false, usedFallbackModel: false, poseReferenceUsed: false, costUsd: 0.05 };
    },
  };
});
vi.mock("@/lib/ai/act-reference-files", async (orig) => {
  const real = await orig<typeof import("@/lib/ai/act-reference-files")>();
  return { ...real, drawActReferenceImage: async (_paths: unknown, act: string | undefined) => (act ? `ref-${act}` : null), loadActReferencePaths: async () => new Map() };
});
vi.mock("@/lib/storage", () => ({
  storage: () => ({
    upload: async (path: string) => {
      spy.uploads.push(path);
      return { error: spy.uploadError ? { message: "x" } : null };
    },
    remove: async (paths: string[]) => {
      spy.removed.push(...paths);
      return { error: null };
    },
  }),
}));
vi.mock("@/lib/venice/client", async (orig) => {
  const real = await orig<typeof import("@/lib/venice/client")>();
  return {
    ...real,
    chat: async (messages: unknown) => {
      spy.chat.push(messages);
      return { content: spy.chatAnswer, costUsd: 0.01 };
    },
  };
});

import { describeRegenRecipes, renderRecipe, swapAssetFile, type RegenContext } from "@/lib/ai/pipeline";
import { compositionFor } from "@/lib/ai/art-direction";
import { regenShotIndex, type ImageRecipe } from "@/lib/ai/image-regen";

const cast = [
  { name: "Helena", age: 32, visual: "long dark hair, olive skin" },
  { name: "Rafael", age: 35, visual: "short curly hair" },
];
const avatarCalls: string[][] = [];
const ctx = (over: Partial<RegenContext> = {}): RegenContext => ({
  storyId: "a1111111-1111-4111-8111-111111111111",
  paragraphs: ["Helena chega ao mercado.", "Rafael a espera.", "Eles conversam.", "Cai a noite.", "Voltam juntos."],
  cast,
  setting: "Paraty, a colonial town by the sea",
  palette: "sea-mist blues, rust",
  narrator: undefined,
  sceneRow: { found: true, intensity: "media", start: 2, end: 4, startAnchor: "", endAnchor: "", participants: ["Helena", "Rafael"], imagePrompt: "", acts: ["missionario"], effects: [] },
  seed: 7,
  intensity: "media",
  refPaths: new Map(),
  avatars: async (names) => {
    avatarCalls.push(names);
    return ["avatar-1", "avatar-2"];
  },
  ...over,
});

const recipe = (over: Partial<ImageRecipe> = {}): ImageRecipe => ({
  assetId: "b2222222-2222-4222-8222-222222222222",
  kind: "listen_image",
  intimate: false,
  paragraph: 2,
  order: 3,
  format: "square",
  description: "Helena and Rafael talk on a balcony",
  characters: ["Helena"],
  outfit: "silk robe",
  place: "balcony at dusk",
  props: "a candle",
  mood: "rose dusk",
  origin: "trace",
  ...over,
});

beforeEach(() => {
  spy.scene.length = 0;
  spy.intimate.length = 0;
  spy.chat.length = 0;
  spy.uploads.length = 0;
  spy.removed.length = 0;
  spy.uploadError = false;
  avatarCalls.length = 0;
});

describe("renderRecipe: imagem de cena", () => {
  it("gera pelo mesmo caminho da geração: descrição, só quem aparece, roupa, lugar, objetos, paleta e cor/luz, 1:1 nas extras", async () => {
    const r = await renderRecipe(ctx(), recipe(), { instruction: "", salt: 4 });
    expect(r).toMatchObject({ model: "seedream-v5-5", costUsd: 0.0255 });
    expect(spy.scene).toHaveLength(1);
    const { prompt, opts } = spy.scene[0];
    expect(opts).toEqual({ aspect: "1:1" });
    expect(prompt).toContain("Helena and Rafael talk on a balcony");
    expect(prompt).toMatch(/ONLY these people appear[^:]*: Helena: long dark hair/);
    expect(prompt).not.toMatch(/Rafael: short curly hair/); // só Helena foi listada
    expect(prompt).toContain("silk robe");
    expect(prompt).toContain("balcony at dusk");
    expect(prompt).toContain("a candle");
    expect(prompt).toContain("sea-mist blues, rust");
    expect(prompt).toContain("rose dusk");
    expect(prompt).toContain(compositionFor(regenShotIndex(3, 4), "scene", 7));
    expect(prompt).not.toMatch(/Extra request/);
  });
  it("a imagem de cena do texto é 16:9", async () => {
    await renderRecipe(ctx(), recipe({ kind: "image", format: "wide" }), { instruction: "", salt: 1 });
    expect(spy.scene[0].opts).toEqual({ aspect: "16:9" });
    expect(spy.scene[0].prompt).toMatch(/^Horizontal editorial illustration/);
  });
  it("a instrução entra no prompt já sanitizada; outro salt = outro enquadramento", async () => {
    await renderRecipe(ctx(), recipe(), { instruction: "mais luz, cum", salt: 1 });
    await renderRecipe(ctx(), recipe(), { instruction: "", salt: 2 });
    expect(spy.scene[0].prompt).toMatch(/Extra request from the editor[^:]*: mais luz/);
    expect(spy.scene[0].prompt.split("Extra request")[1]).not.toMatch(/\bcum\b/);
    const shot = (p: string) => /Composition and camera for this image: ([^.]*)\./.exec(p)?.[1];
    expect(shot(spy.scene[0].prompt)).toBeTruthy();
    expect(shot(spy.scene[0].prompt)).not.toBe(shot(spy.scene[1].prompt));
  });
  it("a IA queria íntima mas a imagem é cena comum: vestidos, sem nudez", async () => {
    await renderRecipe(ctx(), recipe({ converted: true }), { instruction: "", salt: 1 });
    expect(spy.scene[0].prompt).toMatch(/fully clothed/);
  });
});

describe("renderRecipe: imagem íntima", () => {
  const intimate = recipe({ kind: "intimate_image", intimate: true, format: "wide", pose: "lap_embrace", act: "missionario", outfit: "", props: "", description: "tender embrace in bed", mood: "warm low" });

  it("participantes 21+: usa os avatares como base, a pose e o ato, 16:9, instrução e paleta", async () => {
    const r = await renderRecipe(ctx(), intimate, { instruction: "mais ternura", salt: 2 });
    expect(r).toMatchObject({ model: "seedream-v5-5-edit", costUsd: 0.05 });
    expect(avatarCalls).toEqual([["Helena", "Rafael"]]);
    expect(spy.intimate).toHaveLength(1);
    const req = spy.intimate[0];
    expect(req).toMatchObject({
      scene: "tender embrace in bed",
      format: "wide",
      avatars: ["avatar-1", "avatar-2"],
      poseReference: "ref-missionario",
      palette: "sea-mist blues, rust",
      mood: "warm low",
      request: "mais ternura",
      setting: "Paraty, a colonial town by the sea",
    });
    expect(String(req.pose)).toMatch(/astride|lap/i);
    expect(req.shot).toBe(compositionFor(regenShotIndex(3, 2), "intimate", 7));
  });
  it("participante com 19 anos (ou idade desconhecida): o avatar NUNCA é usado como base, nem é lido", async () => {
    for (const age of [19, 20, null as unknown as number]) {
      avatarCalls.length = 0;
      spy.intimate.length = 0;
      await renderRecipe(ctx({ cast: [{ name: "Helena", age, visual: "x" }, cast[1]] }), intimate, { instruction: "", salt: 1 });
      expect(avatarCalls).toEqual([]);
      expect(spy.intimate[0].avatars).toBeNull();
      expect(spy.intimate[0].poseReference).toBeNull();
    }
  });
  it("sem instrução não manda `request`; o ato vem da pose quando a receita não o tem", async () => {
    await renderRecipe(ctx(), { ...intimate, act: undefined, pose: "lap_embrace" }, { instruction: "", salt: 1 });
    expect(spy.intimate[0]).not.toHaveProperty("request");
    expect("poseReference" in spy.intimate[0]).toBe(true);
  });
  it("íntima do modo ouvir é 1:1", async () => {
    await renderRecipe(ctx(), { ...intimate, kind: "listen_image", format: "square" }, { instruction: "", salt: 1 });
    expect(spy.intimate[0].format).toBe("square");
  });
});

/** Banco simulado só com o que swapAssetFile usa: select do caminho atual e update do mesmo asset. */
function fakeDb(o: { current?: string; updateRows?: number; updateThrows?: boolean }) {
  const writes: { set: Record<string, unknown> }[] = [];
  const tx = {
    select: () => ({ from: () => ({ where: () => ({ limit: async () => (o.current ? [{ path: o.current }] : []) }) }) }),
    update: () => ({
      set: (set: Record<string, unknown>) => ({
        where: () => ({
          returning: async () => {
            if (o.updateThrows) throw new Error("falha do banco");
            writes.push({ set });
            return Array.from({ length: o.updateRows ?? 1 }, () => ({ id: "x" }));
          },
        }),
      }),
    }),
  };
  const db = (async (fn: (t: unknown) => unknown) => fn(tx)) as unknown as Parameters<typeof swapAssetFile>[0];
  return { db, writes };
}

describe("swapAssetFile: a troca mantém o assetId e nunca perde a imagem boa", () => {
  const storyId = "a1111111-1111-4111-8111-111111111111";
  it("sobe o novo, aponta o MESMO asset para ele e só então apaga o antigo", async () => {
    const { db, writes } = fakeDb({ current: `${storyId}/ouvir-old.webp` });
    const path = await swapAssetFile(db, storyId, recipe(), { base64: "AAAA", mime: "image/webp" });
    expect(path).toMatch(new RegExp(`^${storyId}/ouvir-[0-9a-f-]{36}\\.webp$`));
    expect(spy.uploads).toEqual([path]);
    expect(writes).toEqual([{ set: { path } }]);
    expect(spy.removed).toEqual([`${storyId}/ouvir-old.webp`]);
  });
  it("prefixos por tipo: íntima 'intima-', cena sem prefixo; PNG do Qwen vira .png", async () => {
    const a = await swapAssetFile(fakeDb({ current: "x/y.webp" }).db, storyId, recipe({ kind: "intimate_image" }), { base64: "A", mime: "image/webp" });
    const b = await swapAssetFile(fakeDb({ current: "x/y.webp" }).db, storyId, recipe({ kind: "image" }), { base64: "A", mime: "image/png" });
    expect(a).toMatch(/\/intima-.+\.webp$/);
    expect(b).toMatch(new RegExp(`^${storyId}/[0-9a-f-]{36}\\.png$`));
  });
  it("falha ao subir: nada muda no banco e o antigo fica", async () => {
    spy.uploadError = true;
    const { db, writes } = fakeDb({ current: "x/old.webp" });
    await expect(swapAssetFile(db, storyId, recipe(), { base64: "A", mime: "image/webp" })).rejects.toThrow("Falha ao salvar a nova imagem.");
    expect(writes).toEqual([]);
    expect(spy.removed).toEqual([]);
  });
  it("banco não registra (asset sumiu ou erro): remove o arquivo NOVO e mantém o antigo", async () => {
    for (const fake of [fakeDb({ current: undefined }), fakeDb({ current: "x/old.webp", updateRows: 0 }), fakeDb({ current: "x/old.webp", updateThrows: true })]) {
      spy.removed.length = 0;
      spy.uploads.length = 0;
      await expect(swapAssetFile(fake.db, storyId, recipe(), { base64: "A", mime: "image/webp" })).rejects.toThrow("Falha ao registrar a nova imagem.");
      expect(spy.removed).toEqual(spy.uploads); // só o novo foi apagado
      expect(spy.removed).not.toContain("x/old.webp");
    }
  });
});

describe("describeRegenRecipes: só chama a IA quando falta rastro", () => {
  it("todas com rastro: nenhuma chamada, custo 0", async () => {
    const r = recipe();
    const out = await describeRegenRecipes(ctx(), [r]);
    expect(out).toEqual({ recipes: [r], costUsd: 0 });
    expect(spy.chat).toHaveLength(0);
  });
  it("sem rastro: uma chamada com os parágrafos-alvo, preenche a receita e devolve o custo", async () => {
    spy.chatAnswer = JSON.stringify({ moments: [{ paragraph: 2, kind: "scene", prompt: "a quiet street", characters: ["Helena"], outfit: "coat", place: "street", props: "lamp", mood_light: "cold blue", pose: "" }] });
    const out = await describeRegenRecipes(ctx(), [recipe({ description: "", origin: "trace" })]);
    expect(spy.chat).toHaveLength(1);
    expect(out.costUsd).toBe(0.01);
    expect(out.recipes[0]).toMatchObject({ description: "a quiet street", outfit: "coat", origin: "described", assetId: recipe().assetId });
    const prompt = JSON.stringify(spy.chat[0]);
    expect(prompt).toMatch(/EXATAMENTE 1 momentos/);
    expect(prompt).toMatch(/Helena chega ao mercado/);
  });
  it("resposta inválida da IA: falha com mensagem e o custo gasto (SpentError)", async () => {
    spy.chatAnswer = JSON.stringify({ moments: [] });
    await expect(describeRegenRecipes(ctx(), [recipe({ description: "" })])).rejects.toMatchObject({ costUsd: 0.01, message: expect.stringMatching(/nenhum momento válido/) });
  });
});
