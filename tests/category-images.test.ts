import { beforeEach, describe, expect, it, vi } from "vitest";
import { characterIdsWithAnyStory } from "@/lib/character-stories";
import { parseSeriesParam, shortSynopsis } from "@/lib/series";
import {
  CATEGORY_IMAGES_PER_CALL,
  CATEGORY_IMAGE_NEGATIVE,
  buildCategoryImagePrompt,
  categoryBatches,
  categoryImageCostUsd,
  safeCategoryText,
} from "@/lib/ai/category-image";
import { GOUACHE_STYLE } from "@/lib/ai/art-direction";

// --- Mocks das actions (admin, banco, Venice, storage) --------------------------------------------------------------

const C1 = "a1111111-1111-4111-8111-111111111111";
const C2 = "b2222222-2222-4222-8222-222222222222";
const C3 = "c3333333-3333-4333-8333-333333333333";

const mocks = vi.hoisted(() => ({
  venice: true,
  rows: [] as Record<string, unknown>[],
  generated: [] as { prompt: string; opts: Record<string, unknown> }[],
  failFor: new Set<string>(),
  uploads: [] as string[],
  removed: [] as string[],
  updates: [] as unknown[],
  revalidated: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => mocks.revalidated.push(p) }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
vi.mock("@/lib/data", () => ({ requireAdmin: async () => ({ id: "admin-1" }) }));
vi.mock("@/lib/db/client", () => ({
  pgErrorCode: () => undefined,
  withViewer: async (_id: string, fn: (tx: unknown) => unknown) =>
    fn({
      select: () => ({ from: () => ({ where: () => ({ orderBy: async () => mocks.rows }) }) }),
      update: () => ({
        set: (v: unknown) => ({
          where: () => ({
            returning: async () => {
              mocks.updates.push(v);
              return [{ id: "x" }];
            },
          }),
        }),
      }),
    }),
}));
vi.mock("@/lib/storage", () => ({
  storage: () => ({
    upload: async (path: string) => {
      mocks.uploads.push(path);
      return { error: null };
    },
    remove: async (paths: string[]) => void mocks.removed.push(...paths),
  }),
}));
vi.mock("@/lib/venice/client", () => ({ veniceEnabled: () => mocks.venice, veniceModels: { image: () => "seedream-v5-5" } }));
vi.mock("@/lib/ai/scene-image", () => {
  class SceneImageError extends Error {
    constructor(message: string, readonly costUsd: number) {
      super(message);
    }
  }
  return {
    SceneImageError,
    generateSceneImage: async (prompt: string, opts: Record<string, unknown>) => {
      mocks.generated.push({ prompt, opts });
      if ([...mocks.failFor].some((n) => prompt.includes(n))) throw new SceneImageError("A moderação da Venice bloqueou a imagem da cena nos dois modelos.", 0.08);
      return { image: { base64: Buffer.from("img").toString("base64"), mime: "image/webp" }, model: "seedream-v5-5", fallback: false, costUsd: 0.03 };
    },
  };
});

import { estimateCategoryImages, generateCategoryImages } from "@/lib/actions/admin-categories";

const row = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, slug: name.toLowerCase(), name, description: "Desejo que cresce devagar.", brief_theme: "", cover_path: null, cover_alt: null, ...over,
});

beforeEach(() => {
  mocks.venice = true;
  mocks.rows = [row(C1, "Slow"), row(C2, "Proibido", { cover_path: "old/c2.webp" }), row(C3, "Segredos")];
  mocks.generated.length = 0;
  mocks.failFor.clear();
  mocks.uploads.length = 0;
  mocks.removed.length = 0;
  mocks.updates.length = 0;
  mocks.revalidated.length = 0;
});

describe("param de URL `series`", () => {
  it("slugs por vírgula; inválidos, vazios e repetidos são ignorados", () => {
    expect(parseSeriesParam("a-b,c, ,A-B,d--e,ok1,a-b")).toEqual(["a-b", "c", "ok1"]);
    expect(parseSeriesParam(undefined)).toEqual([]);
    expect(parseSeriesParam(["x", "y,z"])).toEqual(["x", "y", "z"]);
    expect(parseSeriesParam("../etc,<script>,a%20b")).toEqual([]);
    expect(parseSeriesParam("a".repeat(81))).toEqual([]);
    expect(parseSeriesParam(Array.from({ length: 30 }, (_, i) => `s${i}`).join(","))).toHaveLength(10);
  });
  it("sinopse curta corta em fim de palavra", () => {
    expect(shortSynopsis("curta")).toBe("curta");
    const out = shortSynopsis("palavra ".repeat(40), 50);
    expect(out.length).toBeLessThanOrEqual(50);
    expect(out.endsWith("…")).toBe(true);
    expect(out).not.toMatch(/palav…$/);
  });
});

describe("fila de personagens por tag (regra pura de herança)", () => {
  it("individual vale pelas histórias dos casais; só entram personagens com história lançada da tag", () => {
    // storyIdsByCharacter já aplica a herança (Helena herda s2 do casal); aqui só a seleção.
    const byCharacter = new Map([
      ["helena", new Set(["s1", "s2"])],
      ["marina", new Set(["s9"])],
      ["casal", new Set(["s2"])],
      ["solo", new Set<string>()],
    ]);
    const tagged = new Set(["s2", "s7"]); // lançadas com a tag
    expect([...characterIdsWithAnyStory(byCharacter, tagged)].sort()).toEqual(["casal", "helena"]);
    expect(characterIdsWithAnyStory(byCharacter, new Set()).size).toBe(0);
  });
});

describe("prompt da capa da categoria", () => {
  const p = buildCategoryImagePrompt({ slug: "slow-burn", name: "Slow burn", description: "Desejo que cresce devagar, olhares e tensão.", brief_theme: "tensão lenta" });
  it("3:4 + gouache, sem texto escrito, sem nudez explícita e sem pessoas reais", () => {
    expect(p).toContain("Vertical");
    expect(p).toContain(GOUACHE_STYLE);
    expect(p).toMatch(/No text anywhere in the image/);
    expect(p).toMatch(/no explicit nudity/i);
    expect(p).toMatch(/No identifiable people and no real persons/);
    expect(p).toContain("Slow burn");
    expect(CATEGORY_IMAGE_NEGATIVE).toMatch(/text, letters, words/);
    expect(CATEGORY_IMAGE_NEGATIVE).toMatch(/explicit nudity/);
    expect(CATEGORY_IMAGE_NEGATIVE).toMatch(/real person/);
  });
  it("texto explícito do admin (pt e en) e termos proibidos nunca chegam ao prompt", () => {
    const dirty = buildCategoryImagePrompt({ slug: "x", name: "Sexo oral", description: "cena de sexo anal, blowjob, nude e penetração; ela chora, 19 years old", brief_theme: "gozar na bunda" });
    for (const w of [/sexo/i, /\banal\b/i, /blowjob/i, /\bnude\b/i, /penetra/i, /gozar/i, /bunda/i, /\boral\b/i, /chora|cry/i, /19 years/i]) expect(dirty).not.toMatch(w);
    expect(safeCategoryText("Casal em Paris, luz de velas", 100)).toBe("Casal em Paris, luz de velas");
  });
  it("o motivo é determinístico pelo slug e o texto muito longo é cortado", () => {
    expect(buildCategoryImagePrompt({ slug: "slow-burn", name: "A" })).toBe(buildCategoryImagePrompt({ slug: "slow-burn", name: "A" }));
    expect(safeCategoryText("palavra ".repeat(200), 100).length).toBeLessThanOrEqual(101);
  });
});

describe("custo e lotes", () => {
  it("1 imagem no seedream-v5-5 = US$ 0,03; lotes de 12", () => {
    expect(categoryImageCostUsd("seedream-v5-5")).toBeCloseTo(0.03, 6);
    expect(CATEGORY_IMAGES_PER_CALL).toBe(12);
    expect(categoryBatches(Array.from({ length: 25 }, (_, i) => i)).map((b) => b.length)).toEqual([12, 12, 1]);
  });
  it("estimateCategoryImages: por categoria e total; onlyMissing tira as com capa", async () => {
    const all = await estimateCategoryImages();
    expect(all).toMatchObject({ ok: true, count: 3, totalUsd: 0.09, perCategoryUsd: 0.03, perCallLimit: 12 });
    mocks.rows = mocks.rows.filter((r) => !r.cover_path); // o banco simulado devolve tudo; a action filtra
    mocks.rows = [row(C1, "Slow"), row(C2, "Proibido", { cover_path: "old/c2.webp" }), row(C3, "Segredos")];
    const missing = await estimateCategoryImages({ onlyMissing: true });
    expect(missing).toMatchObject({ ok: true, count: 2, totalUsd: 0.06 });
    expect(missing.ok && missing.items.map((i) => i.id)).toEqual([C1, C3]);
    expect(missing.ok && missing.batches).toEqual([{ ids: [C1, C3], totalUsd: 0.06 }]);
    expect(await estimateCategoryImages({ categoryIds: ["nao-uuid"] })).toEqual({ ok: false, error: "Dados inválidos." });
  });
});

describe("generateCategoryImages", () => {
  it("recusa custo diferente do recálculo, sem chamar a Venice", async () => {
    const r = await generateCategoryImages({ categoryIds: [C1, C3], confirmedCostUsd: 0.01 });
    expect(r).toMatchObject({ ok: false, results: [], error: expect.stringMatching(/O custo mudou: agora é US\$ 0\.09/) });
    expect(mocks.generated).toHaveLength(0);
  });
  it("gera em 3:4 com o negativo da categoria, grava em covers/, troca a capa e só então apaga a antiga", async () => {
    const r = await generateCategoryImages({ categoryIds: [C1, C2, C3], confirmedCostUsd: 0.09 });
    expect(r).toMatchObject({ ok: true, totalUsd: 0.09 });
    expect(r.results.map((x) => [x.id, x.ok])).toEqual([[C1, true], [C2, true], [C3, true]]);
    expect(mocks.generated[0].opts).toMatchObject({ aspect: "3:4", model: "seedream-v5-5", negative: CATEGORY_IMAGE_NEGATIVE });
    expect(mocks.uploads.every((p, i) => p.startsWith(`${[C1, C2, C3][i]}/`) && p.endsWith(".webp"))).toBe(true);
    expect(mocks.removed).toEqual(["old/c2.webp"]);
    expect(mocks.revalidated).toContain("/admin/categorias");
  });
  it("onlyMissing pula as que já têm capa (custo recalculado sobre as que rodam)", async () => {
    const r = await generateCategoryImages({ categoryIds: [C1, C2, C3], onlyMissing: true, confirmedCostUsd: 0.06 });
    expect(r.ok).toBe(true);
    expect(r.results.map((x) => x.id)).toEqual([C1, C3]);
    expect(mocks.removed).toHaveLength(0);
  });
  it("falha de uma categoria (reserva Qwen também falhou) não derruba as outras; o custo da falha entra no total", async () => {
    mocks.failFor.add("Proibido");
    const r = await generateCategoryImages({ categoryIds: [C1, C2, C3], confirmedCostUsd: 0.09 });
    expect(r.ok).toBe(true);
    expect(r.results.map((x) => x.ok)).toEqual([true, false, true]);
    expect(r.results[1]).toMatchObject({ error: expect.stringMatching(/moderação/), costUsd: 0.08 });
    expect(r.totalUsd).toBeCloseTo(0.14, 6);
    expect(mocks.removed).toHaveLength(0); // a capa antiga da que falhou fica
  });
  it("valida entrada: ids, máximo de 12, Venice desativada", async () => {
    expect(await generateCategoryImages({ categoryIds: [], confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: "Dados inválidos." });
    expect(await generateCategoryImages({ categoryIds: ["x"], confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: "Dados inválidos." });
    const many = Array.from({ length: 13 }, (_, i) => `d${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`);
    expect(await generateCategoryImages({ categoryIds: many, confirmedCostUsd: 0.39 })).toMatchObject({ ok: false, error: "No máximo 12 categorias por chamada." });
    mocks.venice = false;
    expect(await generateCategoryImages({ categoryIds: [C1], confirmedCostUsd: 0.03 })).toMatchObject({ ok: false, error: expect.stringMatching(/VENICE_API_KEY/) });
  });
});
