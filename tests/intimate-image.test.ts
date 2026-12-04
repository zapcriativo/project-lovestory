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
  INTIMATE_EDIT_RULES,
  sanitizeIntimateScene,
} from "@/lib/venice/intimate-prompt";
import { imageCostUsd } from "@/lib/ai/estimate";
import { DEFAULT_INTIMATE_EDIT_MODEL, DEFAULT_SCENE_IMAGE_MODEL, INTIMATE_EDIT_PROMPT_LIMIT } from "@/lib/ai/models";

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
    expect(posesFor(2).length).toBe(INTIMATE_POSES.length);
    expect(posesFor(3).length).toBe(INTIMATE_POSES.length); // nenhuma combina com 3: o catálogo todo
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
    const many = choosePoses({ count: INTIMATE_POSES.length, requested: [], used: ["spooning"] });
    // as livres saem primeiro; só no fim (catálogo esgotado) volta a única usada
    expect(many.slice(0, INTIMATE_POSES.length - 1)).not.toContain("spooning");
    expect(many.at(-1)).toBe("spooning");
    expect(new Set(many).size).toBe(INTIMATE_POSES.length);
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
    for (const p of INTIMATE_POSES) expect(user.content).toContain(`- ${p.id}:`);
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

describe("buildIntimateEditPrompt (Qwen Edit, até 1500 caracteres)", () => {
  const RULES = [/over 21/, /consent/, /no violence, restraints, coercion/, /no real or famous people/, /no genital close-up/, /no penetration in the foreground/, /no bodily fluids/];

  it("o limite vem do modelo (promptCharacterLimit 1500)", () => {
    expect(INTIMATE_EDIT_PROMPT_MAX).toBe(INTIMATE_EDIT_PROMPT_LIMIT);
    expect(INTIMATE_EDIT_PROMPT_MAX).toBe(1500);
  });

  it("casal + pose + cena: cabe em 1500 e traz as regras inegociáveis e as duas imagens base", () => {
    const prompt = buildIntimateEditPrompt({
      scene: "Two lovers kiss slowly in the warm lamplight, hands exploring bare shoulders",
      pose: poseDescription("lap_embrace"),
      setting: "a colonial inn in Paraty at night, rain on the shutters",
      subjects: couple,
      format: "wide",
    });
    expect(prompt.length).toBeLessThanOrEqual(1500);
    for (const rule of RULES) expect(prompt).toMatch(rule);
    expect(prompt).toContain(INTIMATE_EDIT_RULES);
    expect(prompt).toMatch(/image 1: Helena, image 2: Rafael/);
    expect(prompt).toContain(poseDescription("lap_embrace"));
    expect(prompt).toMatch(/Keep their faces, hair and body types/);
    expect(prompt).toMatch(/Horizontal/);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: couple, format: "square" })).toMatch(/Square/);
  });

  it("todas as poses × entradas enormes: nunca passa de 1500 e as regras nunca são cortadas", () => {
    const long = "a very long description of something ".repeat(60);
    for (const p of INTIMATE_POSES) {
      const prompt = buildIntimateEditPrompt({
        scene: long,
        pose: p.description,
        setting: long,
        subjects: [
          { name: "Helena ".repeat(20), age: 33, visual: long },
          { name: "Rafael", age: 36, visual: long },
        ],
      });
      expect(prompt.length, p.id).toBeLessThanOrEqual(1500);
      for (const rule of RULES) expect(prompt, p.id).toMatch(rule);
    }
    // pose gigante também é aparada (a posição vem do catálogo, mas a função não confia nisso)
    const huge = buildIntimateEditPrompt({ scene: long, pose: long, setting: long, subjects: couple });
    expect(huge.length).toBeLessThanOrEqual(1500);
    for (const rule of RULES) expect(huge).toMatch(rule);
  });

  it("usa os mesmos sanitizadores: menores/violência/penetração saem; idade mínima 21; só 2 imagens base", () => {
    const prompt = buildIntimateEditPrompt({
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
    const body = prompt.replace(INTIMATE_EDIT_RULES, "");
    expect(body).not.toMatch(/\b(teen|schoolgirl|tied|thrust\w*|cum|crying|petite|girlish|forced|classroom|close-up|penetration)\b/i);
    expect(prompt).toMatch(/Ana: a clearly adult person, 21 years old/);
    expect(prompt).toMatch(/Bia: a clearly adult person, 21 years old/);
    expect(prompt).not.toContain("Caio");
    expect(prompt).not.toMatch(/image 3/);
  });

  it("1 participante usa 'the input image'; sem ninguém, só o casal genérico", () => {
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [couple[0]] })).toMatch(/the adult in the input image \(Helena\)/);
    const none = buildIntimateEditPrompt({ scene: "", subjects: [] });
    expect(none).toMatch(/Draw the adult couple together/);
    expect(none.length).toBeLessThanOrEqual(1500);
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
  it("cena volta ao flux-2-pro; íntima por edição no qwen-edit-uncensored a US$ 0,04", () => {
    expect(DEFAULT_SCENE_IMAGE_MODEL).toBe("flux-2-pro");
    expect(DEFAULT_INTIMATE_EDIT_MODEL).toBe("qwen-edit-uncensored");
    expect(imageCostUsd("qwen-edit-uncensored")).toBeCloseTo(0.04, 5);
    expect(imageCostUsd("qwen-edit-uncensored", 2) + imageCostUsd("seedream-v4")).toBeCloseTo(0.13, 5);
  });
});

// --- cliente: /image/edit e /image/multi-edit ----------------------------------------------------------------------

describe("editImagesDetailed", () => {
  const calls: { url: string; body: Record<string, unknown> }[] = [];
  const png = Buffer.from("PNGBYTES");
  let responses: { status?: number; blurred?: boolean; json?: unknown }[] = [];

  beforeEach(() => {
    calls.length = 0;
    responses = [];
    process.env.VENICE_API_KEY = "teste";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: { body: string }) => {
        calls.push({ url: String(url), body: JSON.parse(init.body) });
        const r = responses.shift() ?? {};
        const headers = new Headers({ "x-venice-is-blurred": String(Boolean(r.blurred)) });
        if (r.status && r.status >= 400) return new Response(JSON.stringify({ error: "x" }), { status: r.status, headers });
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

  it("1 imagem → /image/edit (model + image); lê o corpo binário", async () => {
    const { editImagesDetailed } = await import("@/lib/venice/client");
    const out = await editImagesDetailed({ prompt: "p", images: ["data:image/webp;base64,AAAA"], aspect: "16:9" });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toMatch(/\/image\/edit$/);
    expect(calls[0].body).toMatchObject({ model: "qwen-edit-uncensored", image: "AAAA", prompt: "p", safe_mode: false, aspect_ratio: "16:9" });
    expect(calls[0].body).not.toHaveProperty("modelId");
    expect(out).toMatchObject({ billed: 1, model: "qwen-edit-uncensored" });
    expect(out.images[0].mime).toBe("image/png");
    expect(Buffer.from(out.images[0].base64, "base64").toString()).toBe("PNGBYTES");
  });

  it("2 imagens → /image/multi-edit (modelId + images)", async () => {
    const { editImagesDetailed } = await import("@/lib/venice/client");
    await editImagesDetailed({ prompt: "p", images: ["AAAA", "BBBB"], aspect: "1:1", model: "outro-modelo" });
    expect(calls[0].url).toMatch(/\/image\/multi-edit$/);
    expect(calls[0].body).toMatchObject({ modelId: "outro-modelo", images: ["AAAA", "BBBB"], safe_mode: false, aspect_ratio: "1:1" });
    expect(calls[0].body).not.toHaveProperty("model");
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

  it("422 sai como VeniceError (quem chama decide o fallback), sem nova tentativa", async () => {
    const { editImagesDetailed, VeniceError } = await import("@/lib/venice/client");
    responses = [{ status: 422 }];
    const err = await editImagesDetailed({ prompt: "p", images: ["AAAA"] }).catch((e) => e);
    expect(err).toBeInstanceOf(VeniceError);
    expect(err.status).toBe(422);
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
});

// --- generateIntimateImage: Qwen → Seedream ------------------------------------------------------------------------

describe("generateIntimateImage (Qwen primeiro, Seedream de fallback)", () => {
  const edit = vi.fn();
  const generate = vi.fn();

  beforeEach(() => {
    edit.mockReset();
    generate.mockReset();
    vi.resetModules();
    vi.doMock("@/lib/venice/client", async () => {
      const real = await vi.importActual<typeof import("@/lib/venice/errors")>("@/lib/venice/errors");
      return {
        editImagesDetailed: edit,
        generateImagesDetailed: generate,
        veniceModels: { intimateEdit: () => "qwen-edit-uncensored", intimateImage: () => "seedream-v4" },
        VeniceBlurredError: real.VeniceBlurredError,
        VeniceError: real.VeniceError,
      };
    });
  });
  afterEach(() => vi.doUnmock("@/lib/venice/client"));

  const req = { scene: "two lovers", pose: poseDescription("spooning"), setting: "inn", subjects: couple, format: "wide" as const };
  const img = (mime: string) => ({ base64: "AAAA", mime });

  it("com avatares: Qwen gera, custo US$ 0,04, sem Seedream; o prompt de edição respeita 1500", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "qwen-edit-uncensored" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "qwen-edit-uncensored", fallback: false });
    expect(out.costUsd).toBeCloseTo(0.04, 5);
    expect(generate).not.toHaveBeenCalled();
    const arg = edit.mock.calls[0][0];
    expect(arg.images).toEqual(["A", "B"]);
    expect(arg).toMatchObject({ aspect: "16:9", safeMode: false, rejectBlurred: true });
    expect(arg.prompt.length).toBeLessThanOrEqual(1500);
    expect(arg.prompt).toContain(poseDescription("spooning"));
  });

  it("sem avatar de algum participante: vai direto ao Seedream (sem chamar o Qwen), US$ 0,05", async () => {
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v4" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    for (const avatars of [null, ["A"]]) {
      const out = await generateIntimateImage({ ...req, avatars });
      expect(out).toMatchObject({ model: "seedream-v4", fallback: true, fallbackReason: "no_avatar" });
      expect(out.costUsd).toBeCloseTo(0.05, 5);
    }
    expect(edit).not.toHaveBeenCalled();
    const [prompt, opts] = generate.mock.calls[0];
    expect(prompt).toContain("Pose of the couple");
    expect(opts).toMatchObject({ model: "seedream-v4", safeMode: false, rejectBlurred: true, aspect: "16:9" });
  });

  it("idade < 21 (ou desconhecida) em QUALQUER participante: não usa o Qwen, vai direto ao Seedream com fallbackReason 'age'", async () => {
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v4" });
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
      expect(out, label).toMatchObject({ model: "seedream-v4", fallback: true, fallbackReason: "age" });
      // o texto continua com a idade mínima 21
      expect(generate.mock.calls.at(-1)![0], label).not.toMatch(/\b(18|19|20) years old/);
    }
    expect(edit).not.toHaveBeenCalled();
  });

  it("21 anos exatos ou mais ainda usam o Qwen; qwenAgeAllowed", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "qwen-edit-uncensored" });
    const { generateIntimateImage, qwenAgeAllowed } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, subjects: [{ ...couple[0], age: 21 }, couple[1]], avatars: ["A", "B"] });
    expect(out).toMatchObject({ model: "qwen-edit-uncensored", fallback: false });
    expect(qwenAgeAllowed([{ age: 21 }, { age: 40 }])).toBe(true);
    expect(qwenAgeAllowed([{ age: 20 }])).toBe(false);
    expect(qwenAgeAllowed([{ age: null }])).toBe(false);
    expect(qwenAgeAllowed([{}])).toBe(false);
    expect(qwenAgeAllowed([])).toBe(true);
  });

  it("1 participante com avatar usa 1 imagem base; modo ouvir é 1:1", async () => {
    edit.mockResolvedValue({ images: [img("image/png")], billed: 1, model: "qwen-edit-uncensored" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    await generateIntimateImage({ ...req, subjects: [couple[0]], avatars: ["A"], format: "square" });
    expect(edit.mock.calls[0][0]).toMatchObject({ images: ["A"], aspect: "1:1" });
  });

  it("Qwen com erro (422): cai no Seedream sem perder a imagem", async () => {
    const { VeniceError } = await import("@/lib/venice/client");
    edit.mockRejectedValue(new VeniceError("recusou", 422));
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v4" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    spy.mockRestore();
    expect(out).toMatchObject({ model: "seedream-v4", fallback: true, fallbackReason: "error" });
    expect(out.costUsd).toBeCloseTo(0.05, 5); // a recusa não foi cobrada
  });

  it("Qwen borrado 2× (cobrou 2): Seedream gera e o custo soma Qwen + Seedream", async () => {
    const { VeniceBlurredError } = await import("@/lib/venice/client");
    edit.mockRejectedValue(new VeniceBlurredError(undefined, 2));
    generate.mockResolvedValue({ images: [img("image/webp")], billed: 1, model: "seedream-v4" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B"] });
    expect(out).toMatchObject({ fallback: true, fallbackReason: "blurred" });
    expect(out.costUsd).toBeCloseTo(2 * 0.04 + 0.05, 5);
  });

  it("os dois borrados: IntimateImageError com o custo gasto e blurred=true", async () => {
    const { VeniceBlurredError } = await import("@/lib/venice/client");
    edit.mockRejectedValue(new VeniceBlurredError(undefined, 2));
    generate.mockRejectedValue(new VeniceBlurredError(undefined, 2));
    const { generateIntimateImage, IntimateImageError } = await import("@/lib/ai/intimate-image");
    const err = await generateIntimateImage({ ...req, avatars: ["A", "B"] }).catch((e) => e);
    expect(err).toBeInstanceOf(IntimateImageError);
    expect(err.blurred).toBe(true);
    expect(err.costUsd).toBeCloseTo(2 * 0.04 + 2 * 0.05, 5);
    expect(err.model).toBe("seedream-v4");
  });
});
