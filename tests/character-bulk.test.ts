import { beforeEach, describe, expect, it, vi } from "vitest";

const A = "a1111111-1111-4111-8111-111111111111";
const B = "b2222222-2222-4222-8222-222222222222";
const C = "c3333333-3333-4333-8333-333333333333";
const COUPLE = "d4444444-4444-4444-8444-444444444444";

const mocks = vi.hoisted(() => ({
  venice: true,
  admin: true,
  selects: [] as unknown[][],
  updated: [] as unknown[],
  updateResult: [] as { id: string }[],
  generated: [] as { prompt: string; opts: Record<string, unknown> }[],
  failFor: new Set<string>(),
  stored: [] as string[],
  revalidated: [] as string[],
}));

vi.mock("next/cache", () => ({ revalidatePath: (p: string) => mocks.revalidated.push(p) }));
vi.mock("@/lib/data", () => ({
  requireAdmin: async () => {
    if (!mocks.admin) throw new Error("NEXT_REDIRECT");
    return { id: "admin-1" };
  },
}));
vi.mock("@/lib/db/client", () => ({
  withViewer: async (_id: string, fn: (tx: unknown) => unknown) =>
    fn({
      select: () => {
        const rows = mocks.selects.shift() ?? [];
        const chain = { from: () => chain, where: () => Object.assign(Promise.resolve(rows), { orderBy: async () => rows }) };
        return chain;
      },
      update: () => ({
        set: (v: unknown) => ({
          where: () => ({
            returning: async () => {
              mocks.updated.push(v);
              return mocks.updateResult;
            },
          }),
        }),
      }),
    }),
}));
vi.mock("@/lib/venice/client", () => ({ veniceEnabled: () => mocks.venice, veniceModels: { image: () => "seedream-v5-5" } }));
vi.mock("@/lib/ai/avatar", () => ({
  storeCharacterAvatar: async (_v: string, id: string) => {
    mocks.stored.push(id);
    return { ok: true, path: `${id}/1.webp` };
  },
}));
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

import { estimateCharacterAvatars, generateCharacterAvatarsBatch, setCharactersStatus } from "@/lib/actions/admin-characters-bulk";

const ch = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, kind: "individual", age: 30, visual: `woman called ${name}`, avatar_path: null, ...over });

beforeEach(() => {
  mocks.venice = true;
  mocks.admin = true;
  mocks.selects = [];
  mocks.updated.length = 0;
  mocks.updateResult = [];
  mocks.generated.length = 0;
  mocks.failFor.clear();
  mocks.stored.length = 0;
  mocks.revalidated.length = 0;
});

describe("estimateCharacterAvatars", () => {
  it("só admin", async () => {
    mocks.admin = false;
    await expect(estimateCharacterAvatars()).rejects.toThrow();
  });
  it("por padrão só as sem avatar; sem aparência fica bloqueada com custo 0", async () => {
    mocks.selects = [[ch(A, "Ana"), ch(B, "Bia", { avatar_path: "b/1.webp" }), ch(C, "Cris", { visual: " " })]];
    const r = await estimateCharacterAvatars();
    expect(r).toMatchObject({ ok: true, model: "seedream-v5-5", perImageUsd: 0.03, count: 1, totalUsd: 0.03, perCallLimit: 6 });
    if (!r.ok) return;
    expect(r.items.map((i) => [i.id, i.costUsd, !!i.blocked])).toEqual([[A, 0.03, false], [C, 0, true]]);
    expect(r.worstCasePerImageUsd).toBeGreaterThan(r.perImageUsd);
  });
  it("onlyMissing=false inclui as que já têm; casal usa os 2 membros", async () => {
    mocks.selects = [
      [ch(B, "Bia", { avatar_path: "b/1.webp" }), ch(COUPLE, "Ana & Bia", { kind: "couple", age: null, visual: "" })],
      [{ couple_id: COUPLE, member_id: A }, { couple_id: COUPLE, member_id: B }],
      [{ id: A, name: "Ana", age: 30, visual: "red hair" }, { id: B, name: "Bia", age: 31, visual: "black hair" }],
    ];
    const r = await estimateCharacterAvatars({ onlyMissing: false });
    expect(r).toMatchObject({ ok: true, count: 2, totalUsd: 0.06 });
  });
  it("valida ids", async () => {
    expect(await estimateCharacterAvatars({ characterIds: ["x"] })).toEqual({ ok: false, error: "Dados inválidos." });
  });
});

describe("generateCharacterAvatarsBatch", () => {
  it("valida entrada, limite por chamada e Venice desativada", async () => {
    expect(await generateCharacterAvatarsBatch({ characterIds: [], confirmedCostUsd: 0 })).toMatchObject({ ok: false, error: "Dados inválidos." });
    const many = Array.from({ length: 7 }, (_, i) => `d${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`);
    expect(await generateCharacterAvatarsBatch({ characterIds: many, confirmedCostUsd: 0.21 })).toMatchObject({ ok: false, error: "No máximo 6 personagens por chamada." });
    mocks.venice = false;
    expect(await generateCharacterAvatarsBatch({ characterIds: [A], confirmedCostUsd: 0.03 })).toMatchObject({ ok: false, error: expect.stringMatching(/VENICE_API_KEY/) });
  });
  it("só admin", async () => {
    mocks.admin = false;
    await expect(generateCharacterAvatarsBatch({ characterIds: [A], confirmedCostUsd: 0.03 })).rejects.toThrow();
  });
  it("recusa custo diferente do recálculo, sem chamar a Venice", async () => {
    mocks.selects = [[ch(A, "Ana"), ch(B, "Bia")]];
    const r = await generateCharacterAvatarsBatch({ characterIds: [A, B], confirmedCostUsd: 0.01 });
    expect(r).toMatchObject({ ok: false, results: [], error: expect.stringMatching(/O custo mudou: agora é US\$ 0\.06/) });
    expect(mocks.generated).toHaveLength(0);
  });
  it("gera 1:1 no modelo de avatar, grava e revalida; onlyMissing pula quem já tem", async () => {
    mocks.selects = [[ch(A, "Ana"), ch(B, "Bia", { avatar_path: "b/1.webp" })]];
    const r = await generateCharacterAvatarsBatch({ characterIds: [A, B], confirmedCostUsd: 0.03 });
    expect(r).toMatchObject({ ok: true, totalUsd: 0.03, results: [{ id: A, ok: true, avatarPath: `${A}/1.webp`, costUsd: 0.03 }] });
    expect(mocks.generated[0].opts).toMatchObject({ aspect: "1:1", model: "seedream-v5-5" });
    expect(mocks.generated[0].prompt).toContain("woman called Ana");
    expect(mocks.stored).toEqual([A]);
    expect(mocks.revalidated).toContain("/admin/personagens");
  });
  it("falha de uma (reserva também) não derruba as outras; o custo da falha entra no total", async () => {
    mocks.failFor.add("Bia");
    mocks.selects = [[ch(A, "Ana"), ch(B, "Bia"), ch(C, "Cris")]];
    const r = await generateCharacterAvatarsBatch({ characterIds: [A, B, C], confirmedCostUsd: 0.09 });
    expect(r.ok).toBe(true);
    expect(r.results.map((x) => x.ok)).toEqual([true, false, true]);
    expect(r.results[1]).toMatchObject({ error: expect.stringMatching(/moderação/), costUsd: 0.08 });
    expect(r.totalUsd).toBeCloseTo(0.14, 6);
    expect(mocks.stored).toEqual([A, C]);
  });
  it("personagem sem aparência volta com erro e custo 0, sem chamar a Venice por ela", async () => {
    mocks.selects = [[ch(A, "Ana"), ch(C, "Cris", { visual: "" })]];
    const r = await generateCharacterAvatarsBatch({ characterIds: [A, C], confirmedCostUsd: 0.03 });
    expect(r.results[1]).toMatchObject({ id: C, ok: false, costUsd: 0, error: expect.stringMatching(/aparência/) });
    expect(mocks.generated).toHaveLength(1);
  });
});

describe("setCharactersStatus", () => {
  it("só admin e valida entrada (1 a 200 ids, status)", async () => {
    expect(await setCharactersStatus({ ids: [], status: "published" })).toMatchObject({ ok: false, error: "Dados inválidos." });
    expect(await setCharactersStatus({ ids: [A], status: "x" as "draft" })).toMatchObject({ ok: false });
    const many = Array.from({ length: 201 }, (_, i) => `e${String(i).padStart(7, "0")}-1111-4111-8111-111111111111`);
    expect(await setCharactersStatus({ ids: many, status: "draft" })).toMatchObject({ ok: false, error: "Dados inválidos." });
    mocks.admin = false;
    await expect(setCharactersStatus({ ids: [A], status: "draft" })).rejects.toThrow();
  });
  it("publica as em rascunho e pula as já publicadas e as que não existem", async () => {
    mocks.selects = [[{ id: A, name: "Ana", status: "draft" }, { id: B, name: "Bia", status: "published" }]];
    mocks.updateResult = [{ id: A }];
    const r = await setCharactersStatus({ ids: [A, B, C], status: "published" });
    expect(r).toEqual({
      ok: true,
      changed: 1,
      skipped: [{ id: B, name: "Bia", reason: "já estava publicada" }, { id: C, name: "", reason: "não encontrada" }],
    });
    expect(mocks.updated).toEqual([{ status: "published" }]);
    expect(mocks.revalidated).toContain("/admin/personagens");
  });
  it("despublicar pula quem já é rascunho e não escreve se nada muda", async () => {
    mocks.selects = [[{ id: A, name: "Ana", status: "draft" }]];
    const r = await setCharactersStatus({ ids: [A], status: "draft" });
    expect(r).toMatchObject({ ok: true, changed: 0, skipped: [{ id: A, reason: "já estava em rascunho" }] });
    expect(mocks.updated).toHaveLength(0);
  });
});
