import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { actForPose, ACTS } from "@/lib/ai/acts";
import { EDIT_MODEL_MAX_INPUT_IMAGES, MAX_ACT_REFERENCES, pickActReference, withPoseReference } from "@/lib/ai/act-reference";
import { buildEditImagePrompt } from "@/lib/ai/edit-image";
import { buildIntimateEditPrompt, INTIMATE_EDIT_AVOID, INTIMATE_GENERATION_EDIT_PROMPT_MAX, INTIMATE_EDIT_RULES, poseReferenceSentence } from "@/lib/venice/intimate-prompt";

const longVisual = "long wavy dark auburn hair, warm olive skin, soft curves, green eyes, a small scar on the left eyebrow, freckles across the nose and shoulders, silver rings on both hands";
const couple = [
  { name: "Helena Cristina de Albuquerque Montenegro", age: 32, visual: longVisual },
  { name: "Rafael Augusto de Albuquerque Montenegro", age: 35, visual: longVisual },
];

describe("sorteio da referência", () => {
  it("lista vazia ou ausente = null; o sorteio cobre todos os índices e nunca sai da lista", () => {
    expect(pickActReference([])).toBeNull();
    expect(pickActReference(undefined)).toBeNull();
    const list = ["a", "b", "c"];
    expect(pickActReference(list, () => 0)).toBe("a");
    expect(pickActReference(list, () => 0.5)).toBe("b");
    expect(pickActReference(list, () => 0.999999)).toBe("c");
    expect(pickActReference(list, () => 1)).toBe("c");
  });

  it("limite de 5 por ato", () => {
    expect(MAX_ACT_REFERENCES).toBe(5);
  });
});

describe("withPoseReference (limite de imagens do multi-edit)", () => {
  it("o Qwen aceita 3: 2 avatares + referência cabem, a referência vai por último", () => {
    expect(EDIT_MODEL_MAX_INPUT_IMAGES).toBe(3);
    expect(withPoseReference(["A", "B"], "R")).toEqual({ images: ["A", "B", "R"], referenceIndex: 3 });
    expect(withPoseReference(["A"], "R")).toEqual({ images: ["A", "R"], referenceIndex: 2 });
  });
  it("sem referência, sem avatar ou sem espaço: a referência fica de fora", () => {
    expect(withPoseReference(["A", "B"], null)).toEqual({ images: ["A", "B"], referenceIndex: null });
    expect(withPoseReference([], "R")).toEqual({ images: [], referenceIndex: null });
    expect(withPoseReference(["A", "B", "C"], "R")).toEqual({ images: ["A", "B", "C"], referenceIndex: null });
    expect(withPoseReference(["A", "B", "C", "D"], "R")).toEqual({ images: ["A", "B", "C"], referenceIndex: null });
    expect(withPoseReference(["A", "B", "C"], "R", 5).images).toEqual(["A", "B", "C", "R"]);
  });
});

describe("ato a partir da pose", () => {
  it("acha o primeiro ato da cena que usa a pose; fora dos atos da cena, nada", () => {
    const first = ACTS[0];
    const pose = first.poses[0];
    expect(actForPose([first.id], pose)).toBe(first.id);
    expect(actForPose([], pose)).toBeUndefined();
    expect(actForPose(undefined, pose)).toBeUndefined();
    expect(actForPose([first.id], undefined)).toBeUndefined();
    expect(actForPose([first.id], "pose_que_nao_existe")).toBeUndefined();
  });
});

describe("prompt do Qwen com referência de pose", () => {
  const base = { scene: "two lovers in bed", pose: "side by side, facing each other", setting: "a rustic inn", subjects: couple, format: "wide" as const };

  it("sem referência o prompt não muda", () => {
    expect(buildIntimateEditPrompt(base)).not.toMatch(/pose reference/i);
  });

  it("com referência: a imagem N (depois dos avatares) é só de pose e o prompt cabe no limite com as regras intactas", () => {
    const prompt = buildIntimateEditPrompt({ ...base, poseReference: true });
    expect(prompt).toContain(poseReferenceSentence(3));
    expect(prompt).toMatch(/Image 3 is a pose reference only/);
    expect(prompt).toMatch(/copy ONLY how the bodies are arranged and positioned/);
    expect(prompt).toMatch(/Never copy its faces, bodies, skin, hair, clothing, background or style/);
    expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(prompt).toContain(INTIMATE_EDIT_RULES);
    expect(prompt).toContain(INTIMATE_EDIT_AVOID);
    expect(prompt).toMatch(/over 21/);
    expect(buildIntimateEditPrompt({ ...base, poseReference: true, scene: "x ".repeat(2000) }).length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  });

  it("um avatar só: a referência é a imagem 2", () => {
    expect(buildIntimateEditPrompt({ ...base, subjects: [couple[0]], poseReference: true })).toContain("Image 2 is a pose reference only");
  });
});

describe("prompt da edição de imagem íntima com referência", () => {
  const people = couple.map((c) => ({ ...c, hasAvatar: true }));

  it("a referência vem depois dos retratos; a imagem atual não vai junto", () => {
    const prompt = buildEditImagePrompt({ instruction: "vestido vermelho no chão", intimate: true, people, currentImage: false, avatarsAttached: true, poseReferenceImage: 3 });
    expect(prompt).toContain("Image 3 is a pose reference only");
    expect(prompt).toMatch(/image 1 = Helena/);
    expect(prompt).toMatch(/image 2 = Rafael/);
    expect(prompt).not.toMatch(/Image 1 is the current picture/);
    expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(prompt).toContain(INTIMATE_EDIT_RULES);
    expect(prompt).toContain(INTIMATE_EDIT_AVOID);
  });

  it("cabe no limite mesmo com instrução e contexto longos", () => {
    const prompt = buildEditImagePrompt({ instruction: "mais luz de vela ".repeat(40), intimate: true, contextText: "texto ".repeat(300), people, currentImage: false, avatarsAttached: true, poseReferenceImage: 3 });
    expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(prompt).toContain("Image 3 is a pose reference only");
  });

  it("sem referência ou em imagem comum: nada muda", () => {
    expect(buildEditImagePrompt({ instruction: "mais luz", intimate: true, people, currentImage: true, avatarsAttached: true })).not.toMatch(/pose reference/i);
    expect(buildEditImagePrompt({ instruction: "mais luz", intimate: false, people, currentImage: true, avatarsAttached: true, poseReferenceImage: 3 })).not.toMatch(/pose reference/i);
  });
});

describe("generateIntimateImage com referência de pose", () => {
  const edit = vi.fn();
  const generate = vi.fn();
  beforeEach(() => {
    edit.mockReset();
    generate.mockReset();
    vi.resetModules();
    vi.doMock("@/lib/venice/client", async () => {
      const real = await vi.importActual<typeof import("@/lib/venice/errors")>("@/lib/venice/errors");
      const { pickCheapestSeedream } = await vi.importActual<typeof import("@/lib/ai/estimate")>("@/lib/ai/estimate");
      return {
        editImagesDetailed: edit,
        generateImageOnce: generate,
        veniceModels: {
          intimateEdit: (n: number) => pickCheapestSeedream(n),
          intimateImage: () => pickCheapestSeedream(0),
          imageFallback: () => "qwen-image-3-pro",
          imageFallbackEdit: () => "qwen-image-3-pro-edit",
        },
        VeniceBlurredError: real.VeniceBlurredError,
        VeniceBlockedError: real.VeniceBlockedError,
        VeniceError: real.VeniceError,
      };
    });
  });
  afterEach(() => vi.doUnmock("@/lib/venice/client"));

  const req = { scene: "two lovers", pose: "spooning", setting: "inn", subjects: couple.map((c) => ({ ...c, name: c.name.split(" ")[0] })), format: "wide" as const };
  const img = { base64: "AAAA", mime: "image/png" };

  it("avatares + referência (3 imagens): o Seedream mais barato para 3 é o seedream-v4-edit, e o prompt avisa", async () => {
    edit.mockResolvedValue({ images: [img], billed: 1, model: "seedream-v4-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"], poseReference: "R" });
    expect(out).toMatchObject({ poseReferenceUsed: true, model: "seedream-v4-edit", mode: "edit", fallback: false });
    expect(out.costUsd).toBeCloseTo(0.05, 5);
    const arg = edit.mock.calls[0][0];
    expect(arg.model).toBe("seedream-v4-edit");
    expect(arg.images).toEqual(["A", "B", "R"]);
    expect(arg.prompt).toContain("Image 3 is a pose reference only");
    expect(arg.prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  });

  it("sem referência: só os 2 avatares (seedream-v5-5-edit, US$ 0,0459)", async () => {
    edit.mockResolvedValue({ images: [img], billed: 1, model: "seedream-v5-5-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"], poseReference: null });
    expect(out.poseReferenceUsed).toBe(false);
    expect(out.model).toBe("seedream-v5-5-edit");
    expect(out.costUsd).toBeCloseTo(0.0255 + 2 * 0.010199235, 5);
    expect(edit.mock.calls[0][0].images).toEqual(["A", "B"]);
    expect(edit.mock.calls[0][0].prompt).not.toMatch(/pose reference/i);
  });

  it("o Qwen (2ª opção) recebe os MESMOS avatares + referência", async () => {
    const { VeniceBlurredError } = await import("@/lib/venice/errors");
    edit.mockRejectedValueOnce(new VeniceBlurredError(undefined, 1)).mockResolvedValueOnce({ images: [img], billed: 1, model: "qwen-image-3-pro-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"], poseReference: "R" });
    expect(out).toMatchObject({ model: "qwen-image-3-pro-edit", fallback: true, fallbackReason: "blurred", usedFallbackModel: true, poseReferenceUsed: true });
    expect(edit.mock.calls[1][0]).toMatchObject({ model: "qwen-image-3-pro-edit", images: ["A", "B", "R"] });
  });

  it("gerando do zero (sem avatar) ignora a referência", async () => {
    generate.mockResolvedValue({ images: [{ base64: "AAAA", mime: "image/webp" }], billed: 1, model: "seedream-v5-5" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: null, poseReference: "R" });
    expect(out).toMatchObject({ fallback: true, fallbackReason: "no_avatar", mode: "generate", poseReferenceUsed: false });
    expect(edit).not.toHaveBeenCalled();
    expect(generate.mock.calls[0][0]).not.toMatch(/pose reference/i);
  });
});
