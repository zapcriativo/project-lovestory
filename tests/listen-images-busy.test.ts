import { beforeEach, describe, expect, it, vi } from "vitest";

// Job de imagens do modo ouvir "em aberto": `running`, ou `failed` com passo ainda pendente/falho (dá para "Tentar de
// novo"). Pular / Salvar as prontas / Cancelar encerram e liberam; `failed` sem passo aberto não bloqueia. E a troca
// da imagem avulsa confere de novo (com trava) antes de gravar. Banco, Storage e Venice simulados.

const spy = vi.hoisted(() => ({ uploads: [] as string[], removed: [] as string[], locks: 0 }));
vi.mock("@/lib/storage", () => ({
  storage: () => ({
    upload: async (p: string) => (spy.uploads.push(p), { error: null }),
    remove: async (p: string[]) => (spy.removed.push(...p), { error: null }),
  }),
}));

import { generation_jobs, generation_steps } from "@/lib/db/schema";
import { ListenImagesBusyError, runningListenImagesJob, swapAssetFile } from "@/lib/ai/pipeline";
import type { ImageRecipe } from "@/lib/ai/image-regen";

type Job = { id: string; status: string; settings: Record<string, unknown> | null };
type Step = { job_id: string; status: string };
const state = { jobs: [] as Job[], steps: [] as Step[], updates: 0 };

/** tx mínima: select().from(jobs|steps).where().orderBy()/limit(); a ordem dos jobs já vem da lista (mais novo primeiro). */
function fakeTx() {
  return {
    execute: async () => void spy.locks++,
    select: () => ({
      from: (t: unknown) => {
        const rows = () => (t === generation_jobs ? state.jobs.filter((j) => ["running", "failed"].includes(j.status)) : t === generation_steps ? state.steps.filter((s) => ["pending", "waiting", "running", "failed"].includes(s.status)) : [{ path: "old/a.webp" }]);
        const chain = { orderBy: async () => rows(), limit: async () => rows(), then: (r: (v: unknown) => unknown) => Promise.resolve(rows()).then(r) };
        return { where: () => chain };
      },
    }),
    update: () => ({ set: () => ({ where: () => ({ returning: async () => (state.updates++, [{ id: "x" }]) }) }) }),
  };
}
const tx = fakeTx() as unknown as Parameters<typeof runningListenImagesJob>[0];
const db = (async (fn: (t: unknown) => unknown) => fn(fakeTx())) as unknown as Parameters<typeof swapAssetFile>[0];
const only = { listenImagesOnly: true };
const recipe = { assetId: "b2222222-2222-4222-8222-222222222222", kind: "listen_image" } as ImageRecipe;

beforeEach(() => {
  state.jobs = [];
  state.steps = [];
  state.updates = 0;
  spy.uploads.length = spy.removed.length = 0;
  spy.locks = 0;
});

describe("runningListenImagesJob", () => {
  it("job running de imagens ocupa; de outro tipo (sem listenImagesOnly) não", async () => {
    state.jobs = [{ id: "j0", status: "running", settings: { narrationOnly: true } }];
    expect(await runningListenImagesJob(tx, "s")).toBeNull();
    state.jobs.push({ id: "j1", status: "running", settings: { ...only, regenerateImages: { instruction: "" } } });
    expect(await runningListenImagesJob(tx, "s")).toEqual({ id: "j1", regenerate: true });
  });
  it("job failed com passo falho/pendente (ainda dá 'Tentar de novo') ocupa e devolve o job, com o tipo certo", async () => {
    state.jobs = [{ id: "jf", status: "failed", settings: { ...only, regenerateImages: { instruction: "luz antiga" } } }];
    state.steps = [{ job_id: "jf", status: "failed" }];
    expect(await runningListenImagesJob(tx, "s")).toEqual({ id: "jf", regenerate: true });
    state.jobs = [{ id: "jm", status: "failed", settings: { ...only } }];
    state.steps = [{ job_id: "jm", status: "pending" }];
    expect(await runningListenImagesJob(tx, "s")).toEqual({ id: "jm", regenerate: false });
  });
  it("encerrado libera: Pular/Salvar (passo skipped/done), Cancelar (job canceled) e failed sem passo aberto", async () => {
    state.jobs = [{ id: "jf", status: "failed", settings: only }];
    state.steps = [{ job_id: "jf", status: "skipped" }, { job_id: "jf", status: "done" }];
    expect(await runningListenImagesJob(tx, "s")).toBeNull();
    state.jobs = [{ id: "jc", status: "canceled", settings: only }];
    state.steps = [{ job_id: "jc", status: "failed" }];
    expect(await runningListenImagesJob(tx, "s")).toBeNull();
  });
  it("com um failed encerrado e um running, devolve o running", async () => {
    state.jobs = [{ id: "jr", status: "running", settings: only }, { id: "jf", status: "failed", settings: only }];
    expect((await runningListenImagesJob(tx, "s"))?.id).toBe("jr");
  });
});

describe("troca de imagem avulsa: confere de novo, com trava, antes de gravar", () => {
  it("sem job aberto: pega a trava, grava e apaga a antiga", async () => {
    const path = await swapAssetFile(db, "s", recipe, { base64: "AA", mime: "image/webp" }, { exclusive: true });
    expect(spy.locks).toBe(1);
    expect(state.updates).toBe(1);
    expect(spy.removed).toEqual(["old/a.webp"]);
    expect(spy.uploads).toEqual([path]);
  });
  it("job de imagens abriu durante a geração (running ou failed retomável): não grava, apaga só a nova e avisa com o job", async () => {
    for (const [status, step] of [["running", null], ["failed", "failed"]] as const) {
      state.jobs = [{ id: "jx", status, settings: only }];
      state.steps = step ? [{ job_id: "jx", status: step }] : [];
      state.updates = 0;
      spy.removed.length = spy.uploads.length = 0;
      const err = await swapAssetFile(db, "s", recipe, { base64: "AA", mime: "image/webp" }, { exclusive: true }).catch((e) => e);
      expect(err).toBeInstanceOf(ListenImagesBusyError);
      expect((err as ListenImagesBusyError).jobId).toBe("jx");
      expect(state.updates).toBe(0);
      expect(spy.removed).toEqual(spy.uploads); // só o arquivo novo sai; o antigo continua
    }
  });
  it("o job de refazer todas troca sem a trava exclusiva (ele é o job em aberto)", async () => {
    state.jobs = [{ id: "jx", status: "running", settings: only }];
    await swapAssetFile(db, "s", recipe, { base64: "AA", mime: "image/webp" });
    expect(state.updates).toBe(1);
    expect(spy.locks).toBe(0);
  });
});
