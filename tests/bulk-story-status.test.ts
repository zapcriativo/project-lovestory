import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  rows: [] as unknown[],
  updated: [] as { set: unknown; ids: unknown }[],
  revalidated: [] as string[],
  fail: false,
  asAdmin: true,
}));

vi.mock("@/lib/data", () => ({
  requireAdmin: async () => {
    if (!mocks.asAdmin) throw new Error("NEXT_REDIRECT");
    return { id: "admin-1" };
  },
}));
vi.mock("@/lib/db/client", () => ({
  pgErrorCode: () => undefined,
  withViewer: async (_u: string, fn: (tx: unknown) => unknown) => {
    if (mocks.fail) throw new Error("db");
    return fn({
      select: () => ({ from: () => ({ leftJoin: () => ({ where: async () => mocks.rows }) }) }),
      update: () => ({ set: (set: unknown) => ({ where: async (ids: unknown) => void mocks.updated.push({ set, ids }) }) }),
    });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: (p: string) => mocks.revalidated.push(p) }));
vi.mock("next/navigation", () => ({ redirect: () => undefined }));
vi.mock("drizzle-orm", async (orig) => ({ ...(await orig<typeof import("drizzle-orm")>()), inArray: (_c: unknown, v: unknown) => v }));

import { setStoriesStatus } from "@/lib/actions/admin";
import { planStatusChange } from "@/lib/story-status";

const A = "a1111111-1111-4111-8111-111111111111";
const B = "b2222222-2222-4222-8222-222222222222";
const C = "c3333333-3333-4333-8333-333333333333";
const D = "d4444444-4444-4444-8444-444444444444";
const row = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `T-${id[0]}`, status: "draft", publish_at: "2027-01-01T00:00:00.000Z", body: "texto", ...over });

beforeEach(() => {
  mocks.rows = [];
  mocks.updated = [];
  mocks.revalidated = [];
  mocks.fail = false;
  mocks.asAdmin = true;
});

describe("planStatusChange", () => {
  it("publica rascunho com texto (sem data = agora); explica o resto", () => {
    const rows = [row(A), row(B, { status: "published" }), row(C, { body: "  " }), row(D, { publish_at: null })];
    const r = planStatusChange([A, B, C, D, "x"], rows, "published");
    expect(r.changeIds).toEqual([A, D]);
    expect(r.setNowIds).toEqual([D]);
    expect(r.skipped.map((s) => s.reason)).toEqual(["já estava publicada", "sem texto", "história não encontrada"]);
  });
  it("voltar a rascunho não exige texto nem data", () => {
    const r = planStatusChange([A, B], [row(A, { status: "published", body: null, publish_at: null }), row(B)], "draft");
    expect(r.changeIds).toEqual([A]);
    expect(r.skipped).toEqual([{ id: B, title: "T-b", reason: "já estava em rascunho" }]);
  });
});

describe("setStoriesStatus", () => {
  it("valida a entrada", async () => {
    for (const input of [{ ids: [], status: "published" }, { ids: ["nao-uuid"], status: "draft" }, { ids: [A], status: "archived" }, { ids: Array.from({ length: 201 }, () => A), status: "draft" }]) {
      const r = await setStoriesStatus(input as never);
      expect(r.ok).toBe(false);
      expect(r.error).toBeTruthy();
    }
    expect(mocks.updated).toHaveLength(0);
  });
  it("só admin: sem admin a action não chega ao banco", async () => {
    mocks.asAdmin = false;
    await expect(setStoriesStatus({ ids: [A], status: "published" })).rejects.toThrow();
    expect(mocks.updated).toHaveLength(0);
  });
  it("atualiza só o que muda, sem mexer em publish_at, e revalida", async () => {
    mocks.rows = [row(A), row(B, { status: "published" }), row(C, { body: null })];
    const r = await setStoriesStatus({ ids: [A, B, C, A], status: "published" });
    expect(r).toMatchObject({ ok: true, changed: 1 });
    expect(r.skipped.map((s) => s.id)).toEqual([B, C]);
    expect(mocks.updated).toEqual([{ set: { status: "published" }, ids: [A] }]);
    expect(mocks.revalidated).toEqual(["/"]);
  });
  it("sem publish_at define agora; com data (passada ou futura) mantém", async () => {
    mocks.rows = [row(A, { publish_at: null }), row(B, { publish_at: "2030-01-01T00:00:00.000Z" })];
    const r = await setStoriesStatus({ ids: [A, B], status: "published" });
    expect(r).toMatchObject({ ok: true, changed: 2, skipped: [] });
    expect(mocks.updated[0]).toEqual({ set: { status: "published" }, ids: [B] });
    const now = mocks.updated[1].set as { status: string; publish_at: string };
    expect(mocks.updated[1].ids).toEqual([A]);
    expect(Math.abs(Date.now() - new Date(now.publish_at).getTime())).toBeLessThan(5000);
  });
  it("nada a mudar: ok com changed 0 e sem escrita", async () => {
    mocks.rows = [row(A, { status: "published" })];
    const r = await setStoriesStatus({ ids: [A], status: "published" });
    expect(r).toMatchObject({ ok: true, changed: 0 });
    expect(mocks.updated).toHaveLength(0);
  });
  it("erro de banco vira ok:false", async () => {
    mocks.fail = true;
    const r = await setStoriesStatus({ ids: [A], status: "draft" });
    expect(r).toMatchObject({ ok: false, changed: 0 });
  });
});
