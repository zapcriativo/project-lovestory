import { beforeEach, describe, expect, it, vi } from "vitest";

// Regra do Prazer Guiado nas actions (a regra de verdade vive no banco, ver supabase/tests/guided.test.sql): login obrigatório,
// conta grátis faz UMA sessão completa vitalícia, SEM retomada, Premium ilimitado, falha antes de entregar não gasta a cota.
// Aqui o banco é simulado: `db.access` e as inserções (desfeitas se a transação lança, como no Postgres).

const db = vi.hoisted(() => ({
  viewer: null as null | { id: string; isAdult: boolean },
  access: "free_available" as string,
  inserted: [] as Record<string, unknown>[],
  insertError: null as null | { code: string },
  urls: null as null | Map<string, string>,
  signThrows: false,
  noActs: false,
}));

vi.mock("@/lib/data", () => ({ getViewer: async () => db.viewer, characterAvatarUrl: () => null }));
vi.mock("@/lib/db/client", () => ({
  pgErrorCode: (e: unknown) => (e as { code?: string })?.code,
  withViewer: async (_id: string, fn: (tx: unknown) => Promise<unknown>) => {
    const before = db.inserted.length;
    const tx = {
      execute: async () => ({ rows: [{ access: db.access }] }),
      insert: () => ({
        values: (v: Record<string, unknown>) => ({
          returning: async () => {
            if (db.insertError) throw db.insertError;
            db.inserted.push(v);
            return [{ id: "sess-new" }];
          },
        }),
      }),
    };
    try {
      return await fn(tx);
    } catch (e) {
      db.inserted.length = before; // rollback
      throw e;
    }
  },
}));
vi.mock("@/lib/guided/catalog", () => ({
  loadGuidedCatalog: async () => ({}),
  loadGuidedNarrators: async () => [{ id: "n1", name: "Lara", avatar_path: null, avatar_alt: null }],
}));
vi.mock("@/lib/guided-media", () => ({
  GUIDED_SIGNED_URL_TTL_SECONDS: 10800,
  signGuidedMediaIn: async () => {
    if (db.signThrows) throw new Error("s3 fora");
    return db.urls ?? new Map([["a.mp3", "https://s3/a.mp3"]]);
  },
}));
vi.mock("@/lib/guided/session", async (orig) => {
  const real = await orig<typeof import("@/lib/guided/session")>();
  return {
    ...real,
    buildGuidedPlan: () => ({
      level: 1,
      totalSeconds: 900,
      targetSeconds: 900,
      segments: db.noActs
        ? []
        : [{ kind: "aquecimento", actId: null, name: "Beijo", imagePath: null, seconds: 900, cues: [{ at: 0, lineId: "l1", kind: "instrucao", audioPath: "a.mp3", seconds: 5, text: "oi", music: null }] }],
      musicTracks: [],
      skipLines: [],
      skipped: { warmups: [], acts: [] },
    }),
    planMediaPaths: () => ["a.mp3"],
  };
});

import * as guidedActions from "@/lib/actions/guided";
import { startGuidedSession } from "@/lib/actions/guided";
import { guidedAccessFromDb } from "@/lib/guided/access";

beforeEach(() => {
  Object.assign(db, {
    viewer: { id: "u1", isAdult: true },
    access: "free_available",
    inserted: [],
    insertError: null,
    urls: null,
    signThrows: false,
    noActs: false,
  });
});

describe("guidedAccessFromDb", () => {
  it("só os três estados conhecidos liberam algo", () => {
    expect(guidedAccessFromDb("premium")).toBe("premium");
    expect(guidedAccessFromDb("free_available")).toBe("free_available");
    expect(guidedAccessFromDb("free_used")).toBe("free_used");
    for (const v of ["none", "", null, undefined, "admin"]) expect(guidedAccessFromDb(v)).toBe("none");
  });
});

describe("startGuidedSession", () => {
  it("visitante: not_signed_in, sem tocar no banco", async () => {
    db.viewer = null;
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "not_signed_in" });
    expect(db.inserted).toHaveLength(0);
  });

  it("sem idade confirmada: not_adult", async () => {
    db.viewer = { id: "u1", isAdult: false };
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "not_adult" });
  });

  it("escolhas inválidas: invalid", async () => {
    expect(await startGuidedSession({ minutes: 99 as never })).toMatchObject({ ok: false, code: "invalid" });
  });

  it("conta grátis com a sessão disponível: sessão COMPLETA (não só a introdução), registrada como grátis", async () => {
    const r = await startGuidedSession({});
    expect(r).toMatchObject({ ok: true, freeTrial: true, locked: false, sessionId: "sess-new" });
    expect(db.inserted).toHaveLength(1);
    expect(db.inserted[0]).toMatchObject({ user_id: "u1", free_trial: true });
    expect(db.inserted[0]).not.toHaveProperty("seed");
    if (r.ok) expect(r.segments[0].cues[0].audioUrl).toBe("https://s3/a.mp3");
  });

  it("Premium: ilimitado, sessão comum (não grátis)", async () => {
    db.access = "premium";
    expect(await startGuidedSession({})).toMatchObject({ ok: true, freeTrial: false });
    expect(await startGuidedSession({})).toMatchObject({ ok: true, freeTrial: false });
    expect(db.inserted.map((i) => i.free_trial)).toEqual([false, false]);
  });

  it("conta grátis que já usou: guided_free_used, nada registrado, sem conteúdo", async () => {
    db.access = "free_used";
    const r = await startGuidedSession({});
    expect(r).toMatchObject({ ok: false, code: "guided_free_used" });
    expect(r).not.toHaveProperty("resumable");
    expect(db.inserted).toHaveLength(0);
    expect(r).not.toHaveProperty("segments");
  });

  it("corrida (outra aba gastou no mesmo instante: 23505 ou 42501): guided_free_used e nada fica registrado", async () => {
    for (const code of ["23505", "42501"]) {
      db.insertError = { code };
      expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "guided_free_used" });
      expect(db.inserted).toHaveLength(0);
    }
  });

  it("falha de assinatura (storage) antes de entregar: error e a cota NÃO é gasta (registro desfeito)", async () => {
    db.signThrows = true;
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "error" });
    expect(db.inserted).toHaveLength(0);
  });

  it("nenhum áudio assinado nos atos: error e a cota NÃO é gasta", async () => {
    db.urls = new Map();
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "error" });
    expect(db.inserted).toHaveLength(0);
  });

  it("nada pronto para as escolhas: no_content, sem registrar", async () => {
    db.noActs = true;
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "no_content" });
    expect(db.inserted).toHaveLength(0);
  });

  it("sem idade no banco (none): not_adult", async () => {
    db.access = "none";
    expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "not_adult" });
  });
});

describe("sem retomada", () => {
  it("a action de retomar não existe mais", () => {
    expect(guidedActions).not.toHaveProperty("resumeGuidedSession");
  });

  it("conta grátis que já usou (qualquer momento): sempre guided_free_used, nunca refaz a sessão", async () => {
    db.access = "free_used";
    for (let i = 0; i < 2; i++) expect(await startGuidedSession({})).toMatchObject({ ok: false, code: "guided_free_used" });
    expect(db.inserted).toHaveLength(0);
  });
});
