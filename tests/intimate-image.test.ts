import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  choosePoses,
  INTIMATE_POSES,
  isPoseId,
  normalizeIntimateAnalysis,
  pickPose,
  poseCatalogText,
  poseDescription,
  posesFor,
} from "@/lib/ai/intimate";
import { normalizeListenMoments, parseListenPlan } from "@/lib/ai/listen";
import { intimateScenePrompt, listenMomentsPrompt, listenMomentsSchema, SAFETY_RULES } from "@/lib/ai/prompts";
import {
  buildIntimateEditPrompt,
  buildIntimatePrompt,
  INTIMATE_EDIT_PROMPT_MAX,
  INTIMATE_GENERATION_EDIT_PROMPT_MAX,
  INTIMATE_EDIT_RULES,
  INTIMATE_EDIT_RULES_TRIO,
  sanitizeIntimateScene,
} from "@/lib/venice/intimate-prompt";
import { imageCostUsd, imageUnitCostUsd, pickCheapestSeedream } from "@/lib/ai/estimate";
import {
  DEFAULT_IMAGE_FALLBACK_EDIT_MODEL,
  DEFAULT_IMAGE_FALLBACK_MODEL,
  DEFAULT_INTIMATE_EDIT_MODEL,
  DEFAULT_INTIMATE_IMAGE_MODEL,
  DEFAULT_SCENE_IMAGE_MODEL,
  INTIMATE_EDIT_PROMPT_LIMIT,
} from "@/lib/ai/models";
import { failureKind } from "@/lib/ai/image-failure";
import { parseEditModels, withDefaultEditModel } from "@/lib/ai/edit-models";
import { VeniceBlockedError, VeniceBlurredError, VeniceError } from "@/lib/venice/errors";
import inpaintSample from "../scripts/fixtures/venice-inpaint-models.json";

const couple = [
  { name: "Helena", age: 32, visual: "long wavy dark auburn hair, warm olive skin, soft curves, green eyes, a small scar on the left eyebrow" },
  { name: "Rafael", age: 35, visual: "short dark hair, light stubble, athletic build, brown eyes" },
];

describe("catálogo de posições", () => {
  it("ids únicos e descrições que o sanitizador não altera (nada proibido nas poses)", () => {
    const ids = INTIMATE_POSES.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(12);
    for (const p of INTIMATE_POSES) {
      expect(p.description.length, p.id).toBeGreaterThan(30);
      expect(sanitizeIntimateScene(p.description), p.id).toBe(p.description);
      // regras inegociáveis: nada de amarras, penetração, close genital, fluidos, violência
      expect(p.description, p.id).not.toMatch(/\b(rope|tied|bound|handcuff|restrain|penetrat|thrust|fluid|cum|close-?up|force|pain|cry|asleep|child|young|teen)\b/i);
    }
  });

  it("isPoseId e poseDescription só aceitam o catálogo", () => {
    expect(isPoseId("spooning")).toBe(true);
    expect(isPoseId("inventada")).toBe(false);
    expect(poseDescription("spooning")).toBe(INTIMATE_POSES.find((p) => p.id === "spooning")!.description);
    expect(poseDescription("inventada")).toBe("");
    expect(poseDescription(undefined)).toBe("");
    // Casal (padrão): só as posições a dois; ménage (3 ou mais): só as a três (trio_*).
    expect(posesFor(2).every((p) => p.people === 2)).toBe(true);
    expect(posesFor(undefined)).toEqual(posesFor(2));
    expect(posesFor(3).length).toBeGreaterThanOrEqual(5);
    expect(posesFor(3).every((p) => p.people === 3 && p.id.startsWith("trio_"))).toBe(true);
    expect(posesFor(2).length + posesFor(3).length).toBe(INTIMATE_POSES.length);
    expect(poseCatalogText()).toContain("- spooning:");
  });

  it("pickPose: a pedida vale se existe e não foi usada; senão a primeira livre", () => {
    expect(pickPose("face_to_face", [])).toBe("face_to_face");
    expect(pickPose("face_to_face", ["face_to_face"])).not.toBe("face_to_face");
    expect(pickPose("lixo", [])).toSatisfy(isPoseId);
    expect(pickPose(undefined, ["spooning"], 2, 0)).not.toBe("spooning");
  });

  it("choosePoses: todas diferentes (mesmo que a IA repita) e fora das já usadas", () => {
    const out = choosePoses({ count: 2, requested: ["spooning", "spooning"], used: [] });
    expect(out[0]).toBe("spooning");
    expect(out[1]).not.toBe("spooning");
    const couplePoses = posesFor(2).length;
    const many = choosePoses({ count: couplePoses, requested: [], used: ["spooning"] });
    // as livres saem primeiro; só no fim (catálogo do casal esgotado) volta a única usada
    expect(many.slice(0, couplePoses - 1)).not.toContain("spooning");
    expect(many.at(-1)).toBe("spooning");
    expect(new Set(many).size).toBe(couplePoses);
  });

  it("catálogo esgotado: reutiliza a menos recente", () => {
    const all = INTIMATE_POSES.map((p) => p.id);
    // todas usadas, "spooning" por último: a menos recente é a 1ª da lista de usadas
    const used = [...all.filter((i) => i !== "spooning"), "spooning"];
    expect(pickPose(undefined, used)).toBe(used[0]);
    const next = choosePoses({ count: 2, used });
    expect(next[0]).toBe(used[0]);
    expect(next[1]).toBe(used[1]);
  });
});

describe("poses na análise da cena (normalizeIntimateAnalysis)", () => {
  const paragraphs = Array.from({ length: 20 }, (_, i) => `Parágrafo ${i} com texto.`);
  const base = { has_scene: true, start_paragraph: 8, end_paragraph: 16, participants: ["Helena", "Rafael"] };

  it("guarda a pose pedida e troca a repetida por outra", () => {
    const scene = normalizeIntimateAnalysis(
      {
        ...base,
        moments: [
          { paragraph: 10, image_prompt: "kiss on the bed", pose: "face_to_face" },
          { paragraph: 14, image_prompt: "entwined", pose: "face_to_face" },
        ],
      },
      paragraphs,
      ["Helena", "Rafael"],
      "intensa",
    );
    expect(scene.moments).toHaveLength(2);
    expect(scene.moments![0].pose).toBe("face_to_face");
    expect(scene.moments![1].pose).toSatisfy(isPoseId);
    expect(scene.moments![1].pose).not.toBe("face_to_face");
  });

  it("pose ausente/inválida (formato antigo da IA) é preenchida; leve/média têm 1 pose", () => {
    const intensa = normalizeIntimateAnalysis({ ...base, moments: [{ paragraph: 10, image_prompt: "a" }, { paragraph: 14, image_prompt: "b", pose: "não existe" }] }, paragraphs, ["Helena", "Rafael"], "intensa");
    const poses = intensa.moments!.map((m) => m.pose);
    expect(new Set(poses).size).toBe(2);
    expect(poses.every(isPoseId)).toBe(true);
    const media = normalizeIntimateAnalysis({ ...base, moments: [{ paragraph: 10, image_prompt: "a", pose: "spooning" }] }, paragraphs, ["Helena", "Rafael"], "media");
    expect(media.moments).toHaveLength(1);
    expect(media.moments![0].pose).toBe("spooning");
  });

  it("o prompt da análise traz a lista de posições, pede poses distintas e mantém as regras de segurança", () => {
    const input = { paragraphs: ["a", "b"], characters: couple, setting: "Paraty", intensity: "intensa" as const, maxEffects: 16, imageCount: 2 };
    const [system, user] = intimateScenePrompt(input);
    expect(system.content).toContain(SAFETY_RULES);
    for (const p of posesFor(2)) expect(user.content).toContain(`- ${p.id}:`);
    expect(user.content).not.toContain("- trio_entwined:");
    expect(user.content).toMatch(/"pose"/);
    expect(user.content).toMatch(/posições DIFERENTES/);
    expect(user.content).toMatch(/SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos/);
    expect(intimateScenePrompt({ ...input, intensity: "media", imageCount: 1 })[1].content).not.toMatch(/posições DIFERENTES/);
  });
});

describe("poses nas imagens do modo ouvir", () => {
  const scene = { start: 10, end: 30 };
  const total = 40;
  const raw = (kinds: [number, "scene" | "intimate", string?][]) => ({
    moments: kinds.map(([paragraph, kind, pose]) => ({ paragraph, kind, prompt: `moment ${paragraph}`, pose: pose ?? "" })),
  });
  const opts = { count: 5, total, existing: [], intensity: "intensa", scene, sampleParagraphs: 4 };

  it("cada íntima ganha uma pose; todas diferentes entre si e das já usadas na história", () => {
    const moments = normalizeListenMoments(
      raw([
        [4, "scene"],
        [12, "intimate", "spooning"],
        [18, "intimate", "spooning"],
        [24, "intimate", "face_to_face"],
        [34, "scene"],
      ]),
      { ...opts, usedPoses: ["face_to_face"] },
    );
    const intimate = moments.filter((m) => m.kind === "intimate");
    expect(intimate.length).toBeGreaterThanOrEqual(2);
    const poses = intimate.map((m) => m.pose!);
    expect(poses.every(isPoseId)).toBe(true);
    expect(new Set(poses).size).toBe(poses.length);
    expect(poses).not.toContain("face_to_face"); // já usada na cena principal
    expect(moments.filter((m) => m.kind === "scene").every((m) => m.pose === undefined)).toBe(true);
  });

  it("sem pose da IA e com o catálogo quase esgotado, ainda devolve poses (reaproveita a menos recente)", () => {
    const ids = INTIMATE_POSES.map((p) => p.id);
    const moments = normalizeListenMoments(raw([[12, "intimate"], [18, "intimate"], [24, "intimate"], [28, "intimate"], [31, "intimate"]]), { ...opts, usedPoses: ids });
    for (const m of moments.filter((x) => x.kind === "intimate")) expect(ids).toContain(m.pose);
    const first = moments.find((m) => m.kind === "intimate")!;
    expect(first.pose).toBe(ids[0]); // a menos recente
  });

  it("o prompt do modo ouvir lista as poses, as já usadas, e o schema só aceita ids do catálogo (ou vazio)", () => {
    const input = { paragraphs: ["a"], characters: couple, setting: "x", intensity: "media" as const, targets: [3], scene, existing: [], sampleParagraphs: 2, usedPoses: ["spooning"] };
    const user = listenMomentsPrompt(input)[1].content;
    expect(user).toContain("- face_to_face:");
    expect(user).toMatch(/já usadas na história \(spooning\)/);
    expect(listenMomentsPrompt({ ...input, intensity: "leve" })[1].content).not.toContain("- face_to_face:");
    const pose = listenMomentsSchema.schema.properties.moments.items.properties.pose;
    expect(pose.enum).toEqual(["", ...INTIMATE_POSES.map((p) => p.id)]);
  });

  it("listen_plan guarda a pose das íntimas e continua lendo planos antigos", () => {
    const plan = parseListenPlan({ images: [{ assetId: "a", paragraph: 3, intimate: true, pose: "spooning" }, { assetId: "b", paragraph: 5, intimate: false }] });
    expect(plan?.images).toEqual([
      { assetId: "a", paragraph: 3, intimate: true, pose: "spooning" },
      { assetId: "b", paragraph: 5, intimate: false },
    ]);
  });
});

describe("buildIntimateEditPrompt no limite da edição (2800 caracteres: bloco de gouache + regras)", () => {
  const buildLimit = (input: Parameters<typeof buildIntimateEditPrompt>[0]) => buildIntimateEditPrompt(input, INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  const RULES = [/over 21/, /consent/, /no violence, restraints, coercion/, /no real or famous people/, /no genital close-up/, /no penetration in the foreground/, /no bodily fluids/];

  it("o limite da geração (2800) cabe o bloco de estilo + regras; o legado de 1500 (qwen-edit-uncensored) não é mais oferecido", () => {
    expect(INTIMATE_GENERATION_EDIT_PROMPT_MAX).toBe(2800);
    expect(INTIMATE_EDIT_PROMPT_MAX).toBe(INTIMATE_EDIT_PROMPT_LIMIT);
    expect(INTIMATE_EDIT_PROMPT_MAX).toBe(1500);
  });

  it("casal + pose + cena: cabe no limite e traz as regras inegociáveis e as duas imagens base", () => {
    const prompt = buildLimit({
      scene: "Two lovers kiss slowly in the warm lamplight, hands exploring bare shoulders",
      pose: poseDescription("lap_embrace"),
      setting: "a colonial inn in Paraty at night, rain on the shutters",
      subjects: couple,
      format: "wide",
    });
    expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    for (const rule of RULES) expect(prompt).toMatch(rule);
    expect(prompt).toContain(INTIMATE_EDIT_RULES);
    expect(prompt).toMatch(/image 1: Helena, image 2: Rafael/);
    expect(prompt).toContain(poseDescription("lap_embrace"));
    expect(prompt).toMatch(/Keep their faces, hair and body types/);
    expect(prompt).toMatch(/Horizontal/);
    expect(buildLimit({ scene: "x", subjects: couple, format: "square" })).toMatch(/Square/);
  });

  it("todas as poses × entradas enormes: nunca passa do limite e as regras nunca são cortadas", () => {
    const long = "a very long description of something ".repeat(60);
    for (const p of INTIMATE_POSES) {
      const prompt = buildLimit({
        scene: long,
        pose: p.description,
        setting: long,
        subjects: [
          { name: "Helena ".repeat(20), age: 33, visual: long },
          { name: "Rafael", age: 36, visual: long },
        ],
      });
      expect(prompt.length, p.id).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
      for (const rule of RULES) expect(prompt, p.id).toMatch(rule);
    }
    // pose gigante também é aparada (a posição vem do catálogo, mas a função não confia nisso)
    const huge = buildLimit({ scene: long, pose: long, setting: long, subjects: couple });
    expect(huge.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    for (const rule of RULES) expect(huge).toMatch(rule);
  });

  it("usa os mesmos sanitizadores: menores/violência/penetração saem; idade mínima 21; até 3 imagens base (ménage)", () => {
    const prompt = buildLimit({
      scene: "a young teen schoolgirl tied up, thrusting, cum, close-up, crying",
      pose: "penetration close-up, forced",
      setting: "a classroom",
      subjects: [
        { name: "Ana", age: 18, visual: "19 years old, petite, girlish" },
        { name: "Bia", age: 20, visual: "woman" },
        { name: "Caio", age: 40, visual: "man" },
      ],
    });
    // Tudo o que sobra da cena/pose/lugar/aparência passou pelo sanitizador (as regras, em si, citam as proibições).
    const body = prompt.replace(INTIMATE_EDIT_RULES_TRIO, "");
    expect(body).not.toMatch(/\b(teen|schoolgirl|tied|thrust\w*|cum|crying|petite|girlish|forced|classroom|close-up|penetration)\b/i);
    expect(prompt).toMatch(/Ana: a clearly adult person, 21 years old/);
    expect(prompt).toMatch(/Bia: a clearly adult person, 21 years old/);
    expect(prompt).toMatch(/Caio: a clearly adult person, 40 years old/);
    expect(prompt).toMatch(/image 3: Caio/);
    expect(prompt).not.toMatch(/image 4/);
  });

  it("1 participante usa 'the input image'; sem ninguém, só o casal genérico", () => {
    expect(buildLimit({ scene: "x", subjects: [couple[0]] })).toMatch(/the adult in the input image \(Helena\)/);
    const none = buildLimit({ scene: "", subjects: [] });
    expect(none).toMatch(/Draw the adult couple together/);
    expect(none.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  });

  it("buildIntimatePrompt (Seedream) também aceita a pose, sanitizada, e continua com as regras completas", () => {
    const prompt = buildIntimatePrompt({ scene: "x", pose: `${poseDescription("spooning")}, spread legs`, subjects: couple });
    expect(prompt).toContain(`Pose of the couple: ${poseDescription("spooning")}`);
    expect(prompt).not.toMatch(/spread legs/i);
    expect(prompt).toMatch(/no close-up of genitals, no penetration in the foreground/);
    expect(buildIntimatePrompt({ scene: "x", subjects: couple })).not.toMatch(/Pose of the couple/);
  });
});

describe("modelos e custos", () => {
  it("capa, avatares, cena e íntimas no Seedream (1K); o Qwen só de reserva", () => {
    expect(DEFAULT_SCENE_IMAGE_MODEL).toBe("seedream-v5-5");
    expect(DEFAULT_INTIMATE_IMAGE_MODEL).toBe("seedream-v5-5");
    expect(DEFAULT_INTIMATE_EDIT_MODEL).toBe("seedream-v4-edit"); // 2 avatares + referência (o pior caso)
    expect(DEFAULT_IMAGE_FALLBACK_MODEL).toBe("qwen-image-3-pro");
    expect(DEFAULT_IMAGE_FALLBACK_EDIT_MODEL).toBe("qwen-image-3-pro-edit");
    expect(imageCostUsd("seedream-v5-5")).toBeCloseTo(0.03, 5);
    expect(imageCostUsd("qwen-image-3-pro")).toBeCloseTo(0.05, 5);
    expect(imageCostUsd("qwen-edit-uncensored")).toBeCloseTo(0.04, 5);
  });

  it("preço por imagem base: seedream-v5-5-edit 0,03 + 0,012/imagem; v4-edit fixo; qwen-image-3-pro-edit 0,05 + 0,00345/imagem", () => {
    expect(imageUnitCostUsd("seedream-v5-5-edit", 1)).toBeCloseTo(0.042, 4);
    expect(imageUnitCostUsd("seedream-v5-5-edit", 2)).toBeCloseTo(0.054, 4);
    expect(imageUnitCostUsd("seedream-v5-5-edit", 3)).toBeCloseTo(0.066, 4);
    expect(imageUnitCostUsd("seedream-v4-edit", 3)).toBeCloseTo(0.05, 5);
    expect(imageUnitCostUsd("seedream-v4-edit", 14)).toBeCloseTo(0.05, 5);
    expect(imageUnitCostUsd("qwen-image-3-pro-edit", 3)).toBeCloseTo(0.05 + 3 * 0.00345, 5);
    expect(imageCostUsd("seedream-v5-5-edit", 2, 2)).toBeCloseTo(2 * 0.054, 4);
  });

  it("pickCheapestSeedream: do zero v5-5; 1 imagem base v5-5-edit (0,042); 2 ou mais v4-edit (0,05)", () => {
    expect(pickCheapestSeedream(0)).toBe("seedream-v5-5");
    expect(pickCheapestSeedream(-1)).toBe("seedream-v5-5");
    expect(pickCheapestSeedream(Number.NaN)).toBe("seedream-v5-5");
    expect(pickCheapestSeedream(1)).toBe("seedream-v5-5-edit");
    expect(pickCheapestSeedream(2)).toBe("seedream-v4-edit");
    expect(pickCheapestSeedream(3)).toBe("seedream-v4-edit");
    expect(pickCheapestSeedream(10)).toBe("seedream-v4-edit");
    // v5-5-edit aceita no máximo 10 imagens base: com 12 só o v4-edit (até 14) serve
    expect(pickCheapestSeedream(12)).toBe("seedream-v4-edit");
  });

  it("failureKind: borrada, bloqueada (422, violação, sem imagem) e erro", () => {
    expect(failureKind(new VeniceBlurredError(undefined, 1))).toMatchObject({ kind: "blurred", billed: 1 });
    expect(failureKind(new VeniceBlockedError(undefined, 1))).toMatchObject({ kind: "blocked", billed: 1 });
    expect(failureKind(new VeniceError("x", 422))).toMatchObject({ kind: "blocked", billed: 0 });
    expect(failureKind(new VeniceError("x", 503))).toMatchObject({ kind: "error", billed: 0 });
    expect(failureKind(new Error("rede"))).toMatchObject({ kind: "error", billed: 0 });
  });
});

describe("parseEditModels (amostra real de GET /models?type=inpaint, dez/2026)", () => {
  it("lê model_spec.uncensored e o preço de pricing.inpaint: 9 modelos sem censura, do mais barato", () => {
    const models = parseEditModels(inpaintSample);
    const unc = models.filter((m) => m.uncensored);
    expect(unc.map((m) => m.id)).toEqual([
      "qwen-image-2-1-turbo-edit",
      "seedream-v5-5-edit",
      "qwen-edit-uncensored",
      "qwen-image-3-edit",
      "qwen-image-2-1-pro-edit",
      "qwen-image-3-pro-edit",
      "seedream-v4-edit",
      "seedream-v5-lite-edit",
      "seedream-v5-pro-edit",
    ]);
    const price = Object.fromEntries(unc.map((m) => [m.id, m.priceUsd]));
    expect(price).toMatchObject({
      "seedream-v5-5-edit": 0.03,
      "qwen-image-2-1-turbo-edit": 0.02,
      "qwen-edit-uncensored": 0.04,
      "qwen-image-3-edit": 0.04,
      "qwen-image-3-pro-edit": 0.05,
      "qwen-image-2-1-pro-edit": 0.05,
      "seedream-v4-edit": 0.05,
      "seedream-v5-lite-edit": 0.05,
      "seedream-v5-pro-edit": 0.06,
    });
    expect(unc.every((m) => m.multiImage)).toBe(true);
    expect(unc.find((m) => m.id === "seedream-v5-5-edit")!.pricePerInputImageUsd).toBeCloseTo(0.012, 4);
    // os com censura vêm depois e não somem (ficam desabilitados para íntima no painel)
    expect(models.findIndex((m) => !m.uncensored)).toBe(9);
    expect(models.find((m) => m.id === "qwen-image-2-edit")).toMatchObject({ uncensored: false, priceUsd: 0.05 });
  });

  it("lê o limite do prompt (promptCharacterLimit): o de 1500 (qwen-edit-uncensored) fica abaixo do necessário para o bloco de estilo + regras", () => {
    const models = parseEditModels(inpaintSample);
    expect(models.find((m) => m.id === "qwen-edit-uncensored")?.promptLimit).toBe(1500);
    expect(models.find((m) => m.id === "seedream-v5-5-edit")?.promptLimit).toBe(10000);
    expect(models.filter((m) => m.uncensored && (m.promptLimit ?? Infinity) < INTIMATE_GENERATION_EDIT_PROMPT_MAX).map((m) => m.id)).toEqual(["qwen-edit-uncensored"]);
  });

  it("withDefaultEditModel põe o padrão (Seedream mais barato) em 1º, marcado", () => {
    const models = withDefaultEditModel(parseEditModels(inpaintSample), pickCheapestSeedream(1));
    expect(models[0]).toMatchObject({ id: "seedream-v5-5-edit", default: true, uncensored: true });
    expect(models.filter((m) => m.default)).toHaveLength(1);
    expect(models.filter((m) => m.id === "seedream-v5-5-edit")).toHaveLength(1);
    expect(withDefaultEditModel([], "x-edit")[0]).toMatchObject({ id: "x-edit", default: true });
  });
});

// --- cliente: /image/edit e /image/multi-edit ----------------------------------------------------------------------

describe("editImagesDetailed", () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const png = Buffer.from("PNGBYTES");
  let responses: { status?: number; blurred?: boolean; violation?: boolean; json?: unknown; body?: unknown }[] = [];

  beforeEach(() => {
    calls.length = 0;
    responses = [];
    process.env.VENICE_API_KEY = "teste";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        const r = responses.shift() ?? {};
        const headers = new Headers({ "x-venice-is-blurred": String(Boolean(r.blurred)), "x-venice-is-content-violation": String(Boolean(r.violation)) });
        if (r.status && r.status >= 400) return new Response(JSON.stringify(r.body ?? { error: "x" }), { status: r.status, headers });
        if (r.json) {
          headers.set("content-type", "application/json");
          return new Response(JSON.stringify(r.json), { status: 200, headers });
        }
        headers.set("content-type", "image/png");
        return new Response(png, { status: 200, headers });
      }),
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("1 imagem → /image/edit (model + image); padrão = Seedream mais barato para 1 imagem; lê o corpo binário", async () => {
    const { editImagesDetailed } = await import("@/lib/venice/client");
    const out = await editImagesDetailed({ prompt: "p", images: ["data:image/webp;base64,AAAA"], aspect: "16:9", resolution: "1K" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/image\/edit$/);
    expect(calls[0].body).toMatchObject({ model: "seedream-v5-5-edit", image: "AAAA", prompt: "p", safe_mode: false, aspect_ratio: "16:9", resolution: "1K" });
    expect(calls[0].body).not.toHaveProperty("modelId");
    expect(out).toMatchObject({ billed: 1, model: "seedream-v5-5-edit" });
    expect(out.images[0].mime).toBe("image/png");
    expect(Buffer.from(out.images[0].base64, "base64").toString()).toBe("PNGBYTES");
  });

  it("2 imagens → /image/multi-edit (modelId + images); `resolution` só vai a quem aceita", async () => {
    const { editImagesDetailed } = await import("@/lib/venice/client");
    await editImagesDetailed({ prompt: "p", images: ["AAAA", "BBBB"], aspect: "1:1", model: "outro-modelo", resolution: "1K" });
    expect(calls[0].url).toMatch(/\/image\/multi-edit$/);
    expect(calls[0].body).toMatchObject({ modelId: "outro-modelo", images: ["AAAA", "BBBB"], safe_mode: false, aspect_ratio: "1:1" });
    expect(calls[0].body).not.toHaveProperty("model");
    expect(calls[0].body).not.toHaveProperty("resolution");
    await editImagesDetailed({ prompt: "p", images: ["AAAA", "BBBB", "CCCC"], model: "qwen-image-3-pro-edit", resolution: "1K" });
    expect(calls[1].body).toMatchObject({ modelId: "qwen-image-3-pro-edit", resolution: "1K" });
    await editImagesDetailed({ prompt: "p", images: ["AAAA", "BBBB", "CCCC"], model: "seedream-v4-edit", resolution: "1K" });
    expect(calls[2].body).not.toHaveProperty("resolution"); // v4-edit não tem `resolutions` em GET /models
  });

  it("borrada uma vez: refaz sozinho (cobra 2); borrada duas: VeniceBlurredError com o que foi cobrado", async () => {
    const { editImagesDetailed, VeniceBlurredError } = await import("@/lib/venice/client");
    responses = [{ blurred: true }, {}];
    const ok = await editImagesDetailed({ prompt: "p", images: ["AAAA"] });
    expect(ok.billed).toBe(2);
    expect(calls).toHaveLength(2);

    calls.length = 0;
    responses = [{ blurred: true }, { blurred: true }];
    const err = await editImagesDetailed({ prompt: "p", images: ["AAAA"] }).catch((e) => e);
    expect(err).toBeInstanceOf(VeniceBlurredError);
    expect(err.billed).toBe(2);
    expect(calls).toHaveLength(2); // só 1 nova tentativa
  });

  it("attempts: 1 → borrada não refaz (quem chama tem o próprio fallback)", async () => {
    const { editImagesDetailed, VeniceBlurredError } = await import("@/lib/venice/client");
    responses = [{ blurred: true }];
    const err = await editImagesDetailed({ prompt: "p", images: ["AAAA"], attempts: 1 }).catch((e) => e);
    expect(err).toBeInstanceOf(VeniceBlurredError);
    expect(err.billed).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("422 sai como VeniceBlockedError (status 422), sem nova tentativa; cobrado só se credits_refunded: false", async () => {
    const { editImagesDetailed, VeniceBlockedError, VeniceError } = await import("@/lib/venice/client");
    responses = [{ status: 422 }];
    const err = await editImagesDetailed({ prompt: "p", images: ["AAAA"] }).catch((e) => e);
    expect(err).toBeInstanceOf(VeniceBlockedError);
    expect(err).toBeInstanceOf(VeniceError);
    expect(err.status).toBe(422);
    expect(err.billed).toBe(0);
    expect(calls).toHaveLength(1);
    responses = [{ status: 422, body: { error: "x", credits_refunded: false } }];
    expect((await editImagesDetailed({ prompt: "p", images: ["AAAA"] }).catch((e) => e)).billed).toBe(1);
  });

  it("x-venice-is-content-violation: true → VeniceBlockedError cobrada, sem nova tentativa", async () => {
    const { editImagesDetailed, VeniceBlockedError } = await import("@/lib/venice/client");
    responses = [{ violation: true }];
    const err = await editImagesDetailed({ prompt: "p", images: ["AAAA"] }).catch((e) => e);
    expect(err).toBeInstanceOf(VeniceBlockedError);
    expect(err.billed).toBe(1);
    expect(calls).toHaveLength(1);
  });

  it("aceita resposta em JSON (images[0]) e recusa corpo vazio", async () => {
    const { editImagesDetailed } = await import("@/lib/venice/client");
    responses = [{ json: { images: ["data:image/webp;base64,ZZZZ"] } }];
    const out = await editImagesDetailed({ prompt: "p", images: ["AAAA"] });
    expect(out.images[0]).toEqual({ base64: "ZZZZ", mime: "image/webp" });
    responses = [{ json: {} }];
    await expect(editImagesDetailed({ prompt: "p", images: ["AAAA"] })).rejects.toMatchObject({ status: 422 });
  });

  it("generateImageOnce: 1 tentativa; resolution 1K no seedream-v5-5; borrada/violação/422 lançam sem refazer", async () => {
    const { generateImageOnce, VeniceBlockedError, VeniceBlurredError } = await import("@/lib/venice/client");
    responses = [{ json: { images: ["WWWW"] } }];
    const ok = await generateImageOnce("p", { model: "seedream-v5-5", aspect: "16:9", resolution: "1K" });
    expect(ok).toMatchObject({ billed: 1, model: "seedream-v5-5" });
    expect(calls[0].body).toMatchObject({ model: "seedream-v5-5", aspect_ratio: "16:9", resolution: "1K", safe_mode: false, variants: 1 });
    calls.length = 0;
    responses = [{ json: { images: ["WWWW"] }, blurred: true }];
    expect(await generateImageOnce("p", { model: "seedream-v5-5" }).catch((e) => e)).toBeInstanceOf(VeniceBlurredError);
    responses = [{ json: { images: ["WWWW"] }, violation: true }];
    const blocked = await generateImageOnce("p", { model: "seedream-v5-5" }).catch((e) => e);
    expect(blocked).toBeInstanceOf(VeniceBlockedError);
    expect(blocked.billed).toBe(1);
    responses = [{ status: 422 }];
    expect(await generateImageOnce("p", { model: "seedream-v5-5" }).catch((e) => e)).toBeInstanceOf(VeniceBlockedError);
    responses = [{ json: { images: [] } }];
    expect(await generateImageOnce("p", { model: "seedream-v5-5" }).catch((e) => e)).toMatchObject({ billed: 0, status: 422 });
    expect(calls).toHaveLength(4);
    // seedream-v4 não aceita `resolution`
    calls.length = 0;
    responses = [{ json: { images: ["WWWW"] } }];
    await generateImageOnce("p", { model: "seedream-v4", resolution: "1K" });
    expect(calls[0].body).not.toHaveProperty("resolution");
  });
});

// --- generateIntimateImage: Seedream → Qwen Image 3 Pro --------------------------------------------------------------

describe("generateIntimateImage (Seedream mais barato primeiro, Qwen Image 3 Pro de fallback)", () => {
  const edit = vi.fn();
  const generate = vi.fn();

  let E: typeof import("@/lib/venice/errors");
  beforeEach(async () => {
    edit.mockReset();
    generate.mockReset();
    vi.resetModules();
    // mesma instância dos erros que o módulo testado vai carregar (resetModules recria o registro)
    E = await import("@/lib/venice/errors");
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

  const req = { scene: "two lovers", pose: poseDescription("spooning"), setting: "inn", subjects: couple, format: "wide" as const };
  const img = (mime: string) => ({ base64: "AAAA", mime });
  const V4_EDIT_2 = 0.05; // seedream-v4-edit, preço fixo (o v5-5-edit custaria 0,054 com 2 imagens base)
  const QWEN_EDIT_2 = 0.05 + 2 * 0.00345;

  it("com avatares: seedream-v4-edit edita a partir dos 2 avatares (1K, safe_mode off, 1 tentativa), sem Qwen", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "seedream-v4-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "seedream-v4-edit", mode: "edit", fallback: false, usedFallbackModel: false });
    expect(out.fallbackReason).toBeUndefined();
    expect(out.costUsd).toBeCloseTo(V4_EDIT_2, 5);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(generate).not.toHaveBeenCalled();
    const arg = edit.mock.calls[0][0];
    expect(arg).toMatchObject({ model: "seedream-v4-edit", images: ["A", "B"], aspect: "16:9", safeMode: false, attempts: 1, resolution: "1K" });
    expect(arg.prompt).toContain(poseDescription("spooning"));
    expect(arg.prompt).toContain(INTIMATE_EDIT_RULES);
    // o cenário do trecho substitui o fundo liso do avatar
    expect(arg.prompt).toMatch(/replacing the portraits' plain, white or studio background[^\n]*inn/);
  });

  it("borrada no Seedream → qwen-image-3-pro-edit com os mesmos avatares; custo soma os dois", async () => {
    edit.mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1)).mockResolvedValueOnce({ images: [img("image/png")], billed: 1, model: "qwen-image-3-pro-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "qwen-image-3-pro-edit", mode: "edit", fallback: true, fallbackReason: "blurred", usedFallbackModel: true });
    expect(edit.mock.calls.map((c) => c[0].model)).toEqual(["seedream-v4-edit", "qwen-image-3-pro-edit"]);
    expect(edit.mock.calls[1][0]).toMatchObject({ images: ["A", "B"], attempts: 1, resolution: "1K", safeMode: false });
    expect(out.costUsd).toBeCloseTo(V4_EDIT_2 + QWEN_EDIT_2, 5);
  });

  it("bloqueada (violação cobrada / 422 não cobrado) → Qwen com fallbackReason 'blocked'", async () => {
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    edit.mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 1)).mockResolvedValueOnce({ images: [img("image/png")], billed: 1, model: "qwen-image-3-pro-edit" });
    const a = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(a).toMatchObject({ model: "qwen-image-3-pro-edit", fallbackReason: "blocked" });
    expect(a.costUsd).toBeCloseTo(V4_EDIT_2 + QWEN_EDIT_2, 5);
    edit.mockRejectedValueOnce(new E.VeniceError("recusou", 422)).mockResolvedValueOnce({ images: [img("image/png")], billed: 1, model: "qwen-image-3-pro-edit" });
    const b = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(b).toMatchObject({ fallbackReason: "blocked" });
    expect(b.costUsd).toBeCloseTo(QWEN_EDIT_2, 5);
  });

  it("erro técnico (503) no Seedream → Qwen com fallbackReason 'error'", async () => {
    edit.mockRejectedValueOnce(new E.VeniceError("sem capacidade", 503)).mockResolvedValueOnce({ images: [img("image/png")], billed: 1, model: "qwen-image-3-pro-edit" });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    spy.mockRestore();
    expect(out).toMatchObject({ model: "qwen-image-3-pro-edit", fallback: true, fallbackReason: "error" });
  });

  it("sem avatar de algum participante: gera do zero no seedream-v5-5 (US$ 0,03), sem edição", async () => {
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v5-5" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    for (const avatars of [null, ["A"]]) {
      const out = await generateIntimateImage({ ...req, avatars });
      expect(out).toMatchObject({ model: "seedream-v5-5", mode: "generate", fallback: true, fallbackReason: "no_avatar", scratchReason: "no_avatar", usedFallbackModel: false });
      expect(out.costUsd).toBeCloseTo(0.03, 5);
    }
    expect(edit).not.toHaveBeenCalled();
    const [prompt, opts] = generate.mock.calls[0];
    expect(prompt).toContain("Pose of the couple");
    expect(opts).toMatchObject({ model: "seedream-v5-5", safeMode: false, aspect: "16:9", resolution: "1K" });
  });

  it("idade < 21 (ou desconhecida) em QUALQUER participante: nunca edita do avatar, gera do zero com fallbackReason 'age'", async () => {
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v5-5" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const cases: Record<string, typeof couple> = {
      "19 anos": [couple[0], { ...couple[1], age: 19 }],
      "18 anos": [{ ...couple[0], age: 18 }, couple[1]],
      "20 anos": [{ ...couple[0], age: 20 }, couple[1]],
      "idade nula": [couple[0], { ...couple[1], age: null as unknown as number }],
      "idade ausente": [{ ...couple[0], age: undefined as unknown as number }, couple[1]],
      "idade NaN": [couple[0], { ...couple[1], age: Number.NaN }],
    };
    for (const [label, subjects] of Object.entries(cases)) {
      const out = await generateIntimateImage({ ...req, subjects, avatars: ["A", "B"] });
      expect(out, label).toMatchObject({ model: "seedream-v5-5", mode: "generate", fallback: true, fallbackReason: "age" });
      // o texto continua com a idade mínima 21
      expect(generate.mock.calls.at(-1)![0], label).not.toMatch(/\b(18|19|20) years old/);
    }
    expect(edit).not.toHaveBeenCalled();
  });

  it("idade < 21 e Seedream borrado: o Qwen também gera DO ZERO (qwen-image-3-pro), nunca do avatar", async () => {
    generate.mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1)).mockResolvedValueOnce({ images: [img("image/webp")], billed: 1, model: "qwen-image-3-pro" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, subjects: [couple[0], { ...couple[1], age: 19 }], avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "qwen-image-3-pro", mode: "generate", fallback: true, fallbackReason: "blurred", scratchReason: "age", usedFallbackModel: true });
    expect(generate.mock.calls.map((c) => c[1].model)).toEqual(["seedream-v5-5", "qwen-image-3-pro"]);
    expect(out.costUsd).toBeCloseTo(0.03 + 0.05, 5);
    expect(edit).not.toHaveBeenCalled();
  });

  it("21 anos exatos ou mais ainda editam do avatar; qwenAgeAllowed", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "seedream-v4-edit" });
    const { generateIntimateImage, qwenAgeAllowed } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, subjects: [{ ...couple[0], age: 21 }, couple[1]], avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "seedream-v4-edit", fallback: false });
    expect(qwenAgeAllowed([{ age: 21 }, { age: 40 }])).toBe(true);
    expect(qwenAgeAllowed([{ age: 20 }])).toBe(false);
    expect(qwenAgeAllowed([{ age: null }])).toBe(false);
    expect(qwenAgeAllowed([{}])).toBe(false);
    expect(qwenAgeAllowed([])).toBe(true);
  });

  it("1 participante com avatar usa 1 imagem base; modo ouvir é 1:1", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "seedream-v5-5-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, subjects: [couple[0]], avatars: ["A"], format: "square" });
    expect(edit.mock.calls[0][0]).toMatchObject({ images: ["A"], aspect: "1:1", model: "seedream-v5-5-edit" });
    expect(out.costUsd).toBeCloseTo(0.03 + 0.0119991, 5);
  });

  it("os dois falham: IntimateImageError com o custo somado (borradas/bloqueadas cobradas entram)", async () => {
    edit.mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1)).mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1));
    const { generateIntimateImage, IntimateImageError } = await import("@/lib/ai/intimate-image");
    const err = await generateIntimateImage({ ...req, avatars: ["A", "B"] }).catch((e) => e);
    expect(err).toBeInstanceOf(IntimateImageError);
    expect(err).toMatchObject({ blurred: true, kind: "blurred", model: "qwen-image-3-pro-edit" });
    expect(err.costUsd).toBeCloseTo(V4_EDIT_2 + QWEN_EDIT_2, 5);

    edit.mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 1)).mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 0));
    const blocked = await generateIntimateImage({ ...req, avatars: ["A", "B"] }).catch((e) => e);
    expect(blocked).toMatchObject({ blurred: false, kind: "blocked" });
    expect(blocked.costUsd).toBeCloseTo(V4_EDIT_2, 5);

    generate.mockRejectedValueOnce(new E.VeniceError("x", 503)).mockRejectedValueOnce(new E.VeniceError("y", 503));
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failed = await generateIntimateImage({ ...req, avatars: null }).catch((e) => e);
    spy.mockRestore();
    expect(failed).toMatchObject({ kind: "error", costUsd: 0, model: "qwen-image-3-pro" });
  });
});

// --- generateSceneImage: Seedream → Qwen Image 3 Pro ------------------------------------------------------------------

describe("generateSceneImage (cena não íntima)", () => {
  const generate = vi.fn();
  let E: typeof import("@/lib/venice/errors");
  beforeEach(async () => {
    generate.mockReset();
    vi.resetModules();
    E = await import("@/lib/venice/errors");
    vi.doMock("@/lib/venice/client", async () => {
      const real = await vi.importActual<typeof import("@/lib/venice/errors")>("@/lib/venice/errors");
      return {
        generateImageOnce: generate,
        veniceModels: { sceneImage: () => "seedream-v5-5", image: () => "seedream-v5-5", imageFallback: () => "qwen-image-3-pro" },
        VeniceBlurredError: real.VeniceBlurredError,
        VeniceBlockedError: real.VeniceBlockedError,
        VeniceError: real.VeniceError,
      };
    });
  });
  afterEach(() => vi.doUnmock("@/lib/venice/client"));
  const ok = (model: string) => ({ images: [{ base64: "AAAA", mime: "image/webp" }], billed: 1, model });

  it("Seedream gera (1K, safe_mode off); borrada/bloqueada → Qwen; os dois falham → SceneImageError com o custo", async () => {
    const { generateSceneImage, SceneImageError } = await import("@/lib/ai/scene-image");
    generate.mockResolvedValueOnce(ok("seedream-v5-5"));
    const a = await generateSceneImage("p", { aspect: "16:9" });
    expect(a).toMatchObject({ model: "seedream-v5-5", fallback: false });
    expect(a.costUsd).toBeCloseTo(0.03, 5);
    expect(generate.mock.calls[0][1]).toMatchObject({ model: "seedream-v5-5", aspect: "16:9", safeMode: false, resolution: "1K" });

    generate.mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 1)).mockResolvedValueOnce(ok("qwen-image-3-pro"));
    const b = await generateSceneImage("p", { aspect: "1:1" });
    expect(b).toMatchObject({ model: "qwen-image-3-pro", fallback: true, fallbackReason: "blocked" });
    expect(b.costUsd).toBeCloseTo(0.03 + 0.05, 5);

    generate.mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1)).mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1));
    const err = await generateSceneImage("p", { aspect: "1:1" }).catch((e) => e);
    expect(err).toBeInstanceOf(SceneImageError);
    expect(err).toMatchObject({ kind: "blurred", blurred: true, model: "qwen-image-3-pro" });
    expect(err.costUsd).toBeCloseTo(0.03 + 0.05, 5);
  });

  it("capa (3:4) e avatares (1:1) usam o mesmo caminho: Seedream com o modelo da capa e o Qwen de reserva", async () => {
    const { generateSceneImage } = await import("@/lib/ai/scene-image");
    generate.mockResolvedValueOnce(ok("seedream-v5-5"));
    const cover = await generateSceneImage("p", { aspect: "3:4", model: "seedream-v5-5" });
    expect(cover).toMatchObject({ model: "seedream-v5-5", fallback: false });
    expect(generate.mock.calls[0][1]).toMatchObject({ model: "seedream-v5-5", aspect: "3:4", safeMode: false, resolution: "1K" });
    // borrada → Qwen Image 3 Pro, também 3:4
    generate.mockRejectedValueOnce(new E.VeniceBlurredError(undefined, 1)).mockResolvedValueOnce(ok("qwen-image-3-pro"));
    const avatar = await generateSceneImage("p", { aspect: "1:1", model: "seedream-v5-5" });
    expect(avatar).toMatchObject({ model: "qwen-image-3-pro", fallback: true, fallbackReason: "blurred" });
  });

  it("generateImageVariants: 2 opções; uma que falha nos dois modelos não derruba a outra; nenhuma → SceneImageError com o custo somado", async () => {
    const { generateImageVariants, SceneImageError } = await import("@/lib/ai/scene-image");
    generate.mockResolvedValueOnce(ok("seedream-v5-5")).mockResolvedValueOnce(ok("seedream-v5-5"));
    const two = await generateImageVariants("p", { aspect: "3:4", variants: 2, model: "seedream-v5-5" });
    expect(two.images).toHaveLength(2);
    expect(two.costUsd).toBeCloseTo(2 * 0.03, 5);

    generate.mockReset();
    generate
      .mockResolvedValueOnce(ok("seedream-v5-5"))
      .mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 1))
      .mockRejectedValueOnce(new E.VeniceBlockedError(undefined, 1));
    const partial = await generateImageVariants("p", { aspect: "1:1", variants: 2, model: "seedream-v5-5" });
    expect(partial.images).toHaveLength(1);
    expect(partial.costUsd).toBeCloseTo(0.03 + 0.03 + 0.05, 5);

    generate.mockReset();
    generate.mockRejectedValue(new E.VeniceBlurredError(undefined, 1));
    const none = await generateImageVariants("p", { aspect: "3:4", variants: 2, model: "seedream-v5-5" }).catch((e) => e);
    expect(none).toBeInstanceOf(SceneImageError);
    expect(none).toMatchObject({ kind: "blurred" });
    expect(none.costUsd).toBeCloseTo(2 * (0.03 + 0.05), 5);
  });
});
