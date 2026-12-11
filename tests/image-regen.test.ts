import { describe, expect, it } from "vitest";
import {
  applyDescribedMoments,
  buildImageRecipes,
  checkRegenInstruction,
  isRegenProgress,
  regenFailureMessage,
  regenShotIndex,
  type RecipeJob,
  type RecipeStep,
} from "@/lib/ai/image-regen";
import { EDIT_INSTRUCTION_MAX } from "@/lib/ai/edit-image";
import { compositionFor, SCENE_COMPOSITIONS } from "@/lib/ai/art-direction";
import { sceneImagePrompt } from "@/lib/ai/prompts";
import {
  buildIntimateEditPrompt,
  buildIntimatePrompt,
  INTIMATE_GENERATION_EDIT_PROMPT_MAX,
  INTIMATE_EDIT_RULES,
  INTIMATE_RULES,
} from "@/lib/venice/intimate-prompt";
import { REGENERATE_DESCRIBE_USD, imageCostUsd, regenerateImageUnitCostUsd, regenerateImagesCostUsd } from "@/lib/ai/estimate";

const SCENE = "11111111-1111-4111-8111-111111111111";
const INTIMATE = "22222222-2222-4222-8222-222222222222";
const LISTEN = "33333333-3333-4333-8333-333333333333";
const LISTEN_INTIMATE = "44444444-4444-4444-8444-444444444444";
const OLD_LISTEN = "55555555-5555-4555-8555-555555555555";

const layout = [
  { assetId: SCENE, kind: "image" as const, intimate: false, paragraphIndex: 4 },
  { assetId: LISTEN, kind: "listen_image" as const, intimate: false, paragraphIndex: 9 },
  { assetId: INTIMATE, kind: "intimate_image" as const, intimate: true, paragraphIndex: 14 },
  { assetId: LISTEN_INTIMATE, kind: "listen_image" as const, intimate: true, paragraphIndex: 18 },
  { assetId: OLD_LISTEN, kind: "listen_image" as const, intimate: false, paragraphIndex: 25 },
];
const plan = {
  paragraphSeconds: null,
  estimated: false,
  images: [
    { assetId: LISTEN, paragraph: 9, intimate: false },
    { assetId: LISTEN_INTIMATE, paragraph: 18, intimate: true, pose: "lap_embrace" },
    { assetId: OLD_LISTEN, paragraph: 25, intimate: false },
  ],
};

const jobs: RecipeJob[] = [
  { id: "job1", bible: { setting: "Paraty", cover_brief: "cover", parts: [{ number: 2, outline: "outline 2" }] }, settings: { parts: 3, intensity: "media" } },
  { id: "job2", bible: null, settings: { listenImagesOnly: true } },
];
const steps: RecipeStep[] = [
  { job_id: "job1", kind: "scene_image", part_number: null, result: { asset_id: SCENE } },
  // sceneImagePart(3, "media") = floor(0.4 * 3) + 1 = 2 (a parte 2): ver lib/ai/length.ts
  {
    job_id: "job1",
    kind: "part_text",
    part_number: 2,
    result: { image_prompt: "Helena at the market", image_cast: ["Helena"], image_outfit: "linen dress", image_place: "harbour market at noon", image_props: "baskets of limes", image_mood_light: "golden noon" },
  },
  { job_id: "job1", kind: "part_text", part_number: 1, result: { image_prompt: "other part" } },
  {
    job_id: "job1",
    kind: "intimate_scene",
    part_number: null,
    result: {
      found: true,
      participants: ["Helena", "Rafael"],
      imagePrompt: "first moment",
      moments: [
        { paragraph: 14, anchor: "a", prompt: "first moment", pose: "lap_embrace", act: "missionario", mood: "warm candle" },
        { paragraph: 16, anchor: "b", prompt: "second moment", mood: "amber" },
      ],
      acts: ["missionario"],
    },
  },
  { job_id: "job1", kind: "intimate_image", part_number: null, result: { images: [{ asset_id: INTIMATE, moment: 2, pose: "spooning", act: "missionario" }] } },
  {
    job_id: "job2",
    kind: "listen_images",
    part_number: null,
    result: {
      moments: [
        { paragraph: 9, kind: "scene", prompt: "balcony at dusk", characters: ["Helena"], outfit: "silk robe", place: "balcony, dusk", props: "a candle", mood_light: "rose dusk", pose: "" },
        { paragraph: 18, kind: "intimate", prompt: "bed, warm lamp", characters: ["Helena", "Rafael"], outfit: "ignored", place: "bedroom", props: "ignored", mood_light: "warm low", pose: "lap_embrace" },
        { paragraph: 30, kind: "scene", prompt: "unrelated", characters: [], outfit: "", place: "", props: "", mood_light: "", pose: "" },
      ],
    },
  },
];

describe("instrução opcional ao refazer", () => {
  it("vazia, só espaços, nula e ausente = sem instrução", () => {
    for (const v of [undefined, null, "", "   \n "]) expect(checkRegenInstruction(v)).toEqual({ ok: true, instruction: "" });
  });
  it("preenchida: mesma validação do Editar imagem (limpa espaços; até 500 caracteres)", () => {
    expect(checkRegenInstruction("  deixe   a luz mais quente ")).toEqual({ ok: true, instruction: "deixe a luz mais quente" });
    expect(checkRegenInstruction("x".repeat(EDIT_INSTRUCTION_MAX)).ok).toBe(true);
    const long = checkRegenInstruction("x".repeat(EDIT_INSTRUCTION_MAX + 1));
    expect(long.ok).toBe(false);
  });
  it("recusa menores, escola, violência/coerção e pessoas reais (a mesma lista do Editar imagem)", () => {
    for (const bad of ["ela parece uma menina de 17 anos", "uniforme escolar", "uma garota teen", "amarrada e forçada", "rape scene", "como uma celebridade famosa"]) {
      const r = checkRegenInstruction(bad);
      expect(r.ok, bad).toBe(false);
      if (!r.ok) expect(r.error).toMatch(/não é permitida|não é permitido|até 500/i);
    }
  });
  it("valor que não é texto é recusado", () => {
    expect(checkRegenInstruction(42)).toEqual({ ok: false, error: "Instrução inválida." });
    expect(checkRegenInstruction({})).toEqual({ ok: false, error: "Instrução inválida." });
  });
});

describe("receita de cada imagem, lida dos passos da geração", () => {
  const recipes = buildImageRecipes(layout, jobs, steps, plan);
  const by = (id: string) => recipes.find((r) => r.assetId === id)!;

  it("uma receita por imagem, na ordem de aparição, com formato: 16:9 (cena e íntima do texto) e 1:1 (extras)", () => {
    expect(recipes.map((r) => r.assetId)).toEqual(layout.map((l) => l.assetId));
    expect(recipes.map((r) => r.order)).toEqual([0, 1, 2, 3, 4]);
    expect(recipes.map((r) => r.format)).toEqual(["wide", "square", "wide", "square", "square"]);
  });
  it("imagem de cena: a parte do texto de onde saiu (descrição, elenco, roupa, lugar, objetos, cor/luz)", () => {
    expect(by(SCENE)).toMatchObject({
      description: "Helena at the market",
      characters: ["Helena"],
      outfit: "linen dress",
      place: "harbour market at noon",
      props: "baskets of limes",
      mood: "golden noon",
      intimate: false,
      origin: "trace",
    });
  });
  it("íntima do texto: o momento certo da análise (descrição, cor/luz), a pose e o ato gravados, os participantes", () => {
    expect(by(INTIMATE)).toMatchObject({
      description: "second moment",
      mood: "amber",
      pose: "spooning",
      act: "missionario",
      characters: ["Helena", "Rafael"],
      intimate: true,
    });
  });
  it("extra do modo ouvir: o momento ligado pelo parágrafo e pelo tipo; a íntima não leva roupa nem objetos", () => {
    expect(by(LISTEN)).toMatchObject({ description: "balcony at dusk", outfit: "silk robe", place: "balcony, dusk", props: "a candle", mood: "rose dusk", characters: ["Helena"] });
    expect(by(LISTEN_INTIMATE)).toMatchObject({ description: "bed, warm lamp", outfit: "", props: "", pose: "lap_embrace", place: "bedroom", mood: "warm low" });
  });
  it("sem rastro (imagem antiga do modo ouvir): descrição vazia, mantendo a pose do plano", () => {
    expect(by(OLD_LISTEN).description).toBe("");
    const noTrace = buildImageRecipes([layout[3]], jobs, [], plan);
    expect(noTrace[0]).toMatchObject({ description: "", pose: "lap_embrace", intimate: true });
  });
  it("nunca lança com resultados estranhos ou vazios", () => {
    const weird: RecipeStep[] = [
      { job_id: "job1", kind: "scene_image", part_number: null, result: null },
      { job_id: "job2", kind: "listen_images", part_number: null, result: { moments: "x" } },
      { job_id: "job1", kind: "intimate_image", part_number: null, result: { images: [null, 3] } },
    ];
    expect(() => buildImageRecipes(layout, jobs, weird, null)).not.toThrow();
    expect(buildImageRecipes(layout, [], [], null).every((r) => r.description === "")).toBe(true);
    expect(buildImageRecipes([], jobs, steps, plan)).toEqual([]);
  });
  it("resultado antigo da íntima (só asset_id) é o 1º momento; a geração mais nova vence", () => {
    const legacy: RecipeStep[] = [
      { job_id: "job1", kind: "intimate_scene", part_number: null, result: { found: true, participants: [], imagePrompt: "legacy prompt", moments: undefined, start: 3, startAnchor: "", effects: [] } },
      { job_id: "job1", kind: "intimate_image", part_number: null, result: { asset_id: INTIMATE } },
    ];
    expect(buildImageRecipes([layout[2]], jobs, legacy, null)[0].description).toBe("legacy prompt");
    const twoJobs: RecipeStep[] = [
      { job_id: "job1", kind: "listen_images", part_number: null, result: { moments: [{ paragraph: 9, kind: "scene", prompt: "old", characters: [], outfit: "", place: "", props: "", mood_light: "" }] } },
      { job_id: "job2", kind: "listen_images", part_number: null, result: { moments: [{ paragraph: 9, kind: "scene", prompt: "new", characters: [], outfit: "", place: "", props: "", mood_light: "" }] } },
    ];
    expect(buildImageRecipes([layout[1]], jobs, twoJobs, plan)[0].description).toBe("new");
  });
  it("a descrição sai sanitizada nos campos de aparência (nada explícito vindo da geração)", () => {
    const dirty: RecipeStep[] = [
      { job_id: "job2", kind: "listen_images", part_number: null, result: { moments: [{ paragraph: 9, kind: "scene", prompt: "p", characters: [], outfit: "dress, a teen girl", place: "bar, cum", props: "", mood_light: "dusk, fucks" }] } },
    ];
    const [r] = buildImageRecipes([layout[1]], jobs, dirty, plan);
    expect(`${r.outfit} ${r.place} ${r.mood}`).not.toMatch(/teen|\bcum\b|fuck/i);
  });
});

describe("imagens sem rastro: descrição pela IA", () => {
  const empty = buildImageRecipes(layout, jobs, [], plan);
  const raw = {
    moments: [
      { paragraph: 8, kind: "scene", prompt: "a quiet street at night", characters: ["Helena"], outfit: "coat", place: "street", props: "lamp", mood_light: "cold blue", pose: "" },
      { paragraph: 18, kind: "intimate", prompt: "tender embrace in bed", characters: ["Helena", "Rafael"], outfit: "", place: "bedroom", props: "", mood_light: "warm low", pose: "spooning" },
      { paragraph: 26, kind: "intimate", prompt: "a kiss on a terrace", characters: ["Rafael"], outfit: "", place: "terrace", props: "", mood_light: "warm", pose: "" },
    ],
  };
  it("cada imagem recebe o momento mais perto do seu parágrafo; a íntima continua íntima, com pose do catálogo", () => {
    const out = applyDescribedMoments(empty, raw);
    expect(out.every((r) => r.description)).toBe(true);
    expect(out.every((r) => r.origin === "described")).toBe(true);
    const intimate = out.find((r) => r.assetId === LISTEN_INTIMATE)!;
    expect(intimate).toMatchObject({ description: "tender embrace in bed", intimate: true, pose: "lap_embrace" }); // a pose do plano vale
    expect(out.find((r) => r.assetId === INTIMATE)!.pose).toMatch(/\w+/); // íntima do texto ganha uma pose
    expect(out.find((r) => r.assetId === INTIMATE)!.description).toBeTruthy();
  });
  it("cena comum que a IA marcou como íntima vira cena vestida (converted), sem cor/luz quente da íntima", () => {
    const out = applyDescribedMoments(empty, raw);
    const converted = out.find((r) => r.assetId === OLD_LISTEN)!;
    expect(converted.converted).toBe(true);
    expect(converted.mood).toBe("");
  });
  it("quem já tem descrição não muda; sem nada a descrever não exige resposta da IA", () => {
    const full = buildImageRecipes(layout, jobs, steps, plan).map((r) => ({ ...r, description: r.description || "x" }));
    expect(applyDescribedMoments(full, null)).toEqual(full);
  });
  it("resposta sem nenhum momento válido: erro", () => {
    expect(() => applyDescribedMoments(empty, { moments: [] })).toThrow(/nenhum momento válido/);
    expect(() => applyDescribedMoments(empty, "lixo")).toThrow();
  });
});

describe("enquadramento novo a cada vez", () => {
  it("o sorteio muda com o salt e é estável para o mesmo salt", () => {
    const order = 3;
    expect(compositionFor(regenShotIndex(order, 5), "scene", 7)).toBe(compositionFor(regenShotIndex(order, 5), "scene", 7));
    const used = new Set(Array.from({ length: SCENE_COMPOSITIONS.length }, (_, salt) => compositionFor(regenShotIndex(order, salt + 1), "scene", 7)));
    expect(used.size).toBeGreaterThan(1);
    expect(regenShotIndex(order, 0)).toBe(order + 1); // salt mínimo 1: nunca o mesmo índice da posição
  });
});

describe("custo de refazer", () => {
  it("a imagem de cena custa o Seedream de cena; a íntima, a edição a partir dos avatares", () => {
    expect(regenerateImageUnitCostUsd(false)).toBeCloseTo(imageCostUsd("seedream-v5-5", 1), 6);
    expect(regenerateImageUnitCostUsd(true)).toBeGreaterThan(regenerateImageUnitCostUsd(false));
  });
  it("total = cenas + íntimas (+ a descrição pela IA só se alguma não tem rastro); zero imagens = 0", () => {
    const plain = regenerateImagesCostUsd({ scene: 3, intimate: 2 });
    expect(plain).toBeCloseTo(3 * regenerateImageUnitCostUsd(false) + 2 * regenerateImageUnitCostUsd(true), 6);
    expect(regenerateImagesCostUsd({ scene: 3, intimate: 2, describe: true })).toBeCloseTo(plain + REGENERATE_DESCRIBE_USD, 6);
    expect(regenerateImagesCostUsd({ scene: 0, intimate: 0, describe: true })).toBe(0);
    expect(regenerateImagesCostUsd({ scene: -1, intimate: 0 })).toBe(0);
  });
});

describe("progresso do passo e mensagem de falha", () => {
  it("reconhece o progresso de 'refazer todas' (e só ele)", () => {
    expect(isRegenProgress({ regenerate: true, moments: [], generated: {} })).toBe(true);
    expect(isRegenProgress({ moments: [], generated: {} })).toBe(false);
    expect(isRegenProgress(null)).toBe(false);
    expect(isRegenProgress({ regenerate: true, moments: "x", generated: {} })).toBe(false);
  });
  it("a mensagem diz o que ficou pronto e que as outras continuam como estavam, sem jargão", () => {
    const msg = regenFailureMessage({ done: 3, total: 7, failed: 2, reason: "A Venice borrou a imagem duas vezes." });
    expect(msg).toBe("Refeitas 3 de 7 imagens; 2 falharam. As que falharam continuam como estavam. A Venice borrou a imagem duas vezes.");
    expect(regenFailureMessage({ done: 0, total: 1, failed: 1 })).toMatch(/^Refeitas 0 de 1 imagem; 1 falhou\./);
    expect(msg).not.toMatch(/seedream|qwen|http|422/i);
  });
});

describe("a instrução do admin entra nos prompts, sanitizada e abaixo das regras de segurança", () => {
  const nasty = "mais luz quente, ela chupa ele, cum, a teen girl";
  const cast = [{ name: "Helena", visual: "dark hair" }];
  it("cena: o pedido vai no fim, sem termo explícito, e as regras de adultos continuam", () => {
    const p = sceneImagePrompt("a balcony", { characters: cast, setting: "Paraty" }, "square", { request: nasty });
    expect(p).toMatch(/Extra request from the editor[^:]*: mais luz quente/);
    const request = p.split("Extra request from the editor")[1] ?? "";
    expect(request).not.toMatch(/chup|\bcum\b|teen/i);
    expect(p).toMatch(/All characters are clearly adults/);
    expect(p.indexOf("All characters are clearly adults")).toBeLessThan(p.indexOf("Extra request"));
    expect(sceneImagePrompt("a balcony", { characters: cast, setting: "" }, "square")).not.toMatch(/Extra request/);
  });
  it("íntima do zero: depois das regras e do momento, sanitizado; sem pedido nada muda", () => {
    const p = buildIntimatePrompt({ scene: "the couple on a bed", subjects: [], request: nasty });
    expect(p).toContain(INTIMATE_RULES);
    expect(p.indexOf(INTIMATE_RULES)).toBeLessThan(p.indexOf("Extra request"));
    expect((p.split("Extra request")[1] ?? "")).not.toMatch(/chup|\bcum\b|teen/i);
    expect(p).toMatch(/Extra request from the editor \(adults only; the rules above always win\): mais luz quente/);
    expect(buildIntimatePrompt({ scene: "the couple on a bed", subjects: [] })).not.toMatch(/Extra request/);
  });
  it("íntima por edição: entra no limite (2800), nunca corta as regras e some antes delas se faltar espaço", () => {
    const base = { scene: "x", subjects: [{ name: "Helena", age: 30, visual: "dark hair" }, { name: "Rafael", age: 33, visual: "beard" }] };
    const withRequest = buildIntimateEditPrompt({ ...base, request: "mais luz quente" });
    expect(withRequest).toMatch(/Extra request from the editor \(adults only; the rules below always win\): mais luz quente/);
    expect(withRequest).toContain(INTIMATE_EDIT_RULES);
    const huge = buildIntimateEditPrompt({ ...base, setting: "y ".repeat(900), pose: "p ".repeat(500), scene: "s ".repeat(900), request: "r ".repeat(400) }, INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(huge.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(huge).toContain(INTIMATE_EDIT_RULES);
    expect(buildIntimateEditPrompt({ ...base, request: nasty })).not.toMatch(/Extra request[^\n]*(chup|\bcum\b|teen)/i);
  });
});
