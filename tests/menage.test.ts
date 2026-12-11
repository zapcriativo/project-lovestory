import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ACTS, ACT_OPTIONS, defaultActs, getAct, isActId, isTrioAct, normalizeActs, TRIO_ACTS, TRIO_ACT_OPTIONS } from "@/lib/ai/acts";
import { imageCostUsd, imageUnitCostUsd, pickCheapestSeedream } from "@/lib/ai/estimate";
import { isMenage, MENAGE_PEOPLE, MENAGE_TAG } from "@/lib/ai/menage";
import { choosePoses, INTIMATE_POSES, isPoseId, poseCatalogText, poseDescription, posesFor } from "@/lib/ai/poses";
import { normalizeIntimateAnalysis } from "@/lib/ai/intimate";
import { biblePrompt, intimateScenePrompt, partPrompt, SAFETY_RULES, type Bible, type GenerationSettings } from "@/lib/ai/prompts";
import { buildIntimateEditPrompt, buildIntimatePrompt, INTIMATE_EDIT_RULES_TRIO, INTIMATE_RULES, INTIMATE_RULES_TRIO, sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

const trio = [
  { name: "Helena", age: 32, visual: "long wavy dark auburn hair, warm olive skin, green eyes" },
  { name: "Rafael", age: 35, visual: "short dark hair, light stubble, athletic build" },
  { name: "Camila", age: 29, visual: "short blonde hair, freckles, brown eyes" },
];

const settings = (extra: Partial<GenerationSettings> = {}): GenerationSettings => ({
  targetMinutes: 10,
  parts: 1,
  wordsPerPart: 1500,
  intensity: "media",
  images: true,
  narration: true,
  ambient: false,
  ...extra,
});

const bible: Bible = {
  title: "T",
  subtitle: "S",
  synopsis: "x",
  tags: [],
  setting: "Lisboa",
  tone: "íntimo",
  characters: trio.map((c) => ({ ...c, description: "d" })),
  cover_brief: "c",
  cover_alt: "a",
  parts: [{ number: 1, outline: "o" }],
};

describe("tag de estilo Ménage (seed e migration)", () => {
  it("seed.sql e a migration criam a tag `menage` (style) depois de poliamor, sem duplicar", () => {
    const seed = readFileSync("supabase/seed.sql", "utf8");
    expect(seed).toMatch(/\('menage', 'Ménage', 'style', 25\)/);
    expect(seed.indexOf("'poliamor'")).toBeLessThan(seed.indexOf("'menage'"));
    const migration = readFileSync("supabase/migrations/20270107000000_tag_menage.sql", "utf8");
    expect(migration).toMatch(/values \('menage', 'Ménage', 'style', 25\)\s+on conflict \(slug\) do nothing/);
    expect(migration).toMatch(/'Threesome'/);
    expect(migration).toMatch(/'Trío'/);
    expect(migration).toMatch(/'Ménage à trois'/);
    expect(migration).toMatch(/on conflict \(tag_id, language\) do nothing/);
  });

  it("isMenage só vale com a tag", () => {
    expect(MENAGE_TAG).toBe("menage");
    expect(isMenage(settings({ tagSlugs: ["menage", "casal"] }))).toBe(true);
    expect(isMenage(settings({ tagSlugs: ["casal"] }))).toBe(false);
    expect(isMenage(settings())).toBe(false);
    expect(isMenage(null)).toBe(false);
  });
});

describe("prompts de texto: bloco do ménage só com a tag", () => {
  const withTag = settings({ tagSlugs: ["menage"], acts: ["trio_oral", "trio_revezando"] });
  const without = settings({ acts: ["oral_ela", "missionario"] });
  const tagList = ["casal", "menage", "media"];

  it("bíblia: TRÊS adultos, consentimento de todos, sem coerção; 3 a N personagens; tag obrigatória", () => {
    const [system, user] = biblePrompt("t", "", withTag, tagList);
    expect(system.content).toContain(SAFETY_RULES);
    expect(user.content).toMatch(/Estilo ménage/);
    expect(user.content).toMatch(/TRÊS adultos/);
    expect(user.content).toMatch(/CONTÍNUO de TODOS/);
    expect(user.content).toMatch(/Ninguém fica de fora/);
    expect(user.content).toMatch(/Sem coerção, sem pressão de grupo, sem abuso de poder/);
    expect(user.content).toMatch(/ciúme/);
    expect(user.content).toMatch(/crie 3 nova\(s\)/); // sem elenco existente a IA cria os três
    expect(user.content).toMatch(/"characters": 3 a /);
    expect(user.content).toMatch(/Tags escolhidas pelo editor[^\n]*menage/);
  });

  it("bíblia com 2 personagens do elenco: a IA cria a terceira; regeneração de texto nunca cria", () => {
    const cast = [
      { id: "1", slug: "h", name: "Helena", age: 32, origin: null, bio: "d", visual: "v", coupleName: null, stories: [] },
      { id: "2", slug: "r", name: "Rafael", age: 35, origin: null, bio: "d", visual: "v", coupleName: null, stories: [] },
    ] as never;
    expect(biblePrompt("t", "", withTag, tagList, cast)[1].content).toMatch(/crie 1 nova\(s\)/);
    expect(biblePrompt("t", "", { ...withTag, regenerateText: { instruction: "" } } as GenerationSettings, tagList, cast)[1].content).toMatch(/não cria personagem nova/);
  });

  it("sem a tag nada do ménage aparece (bíblia e partes)", () => {
    expect(biblePrompt("t", "", without, tagList)[1].content).not.toMatch(/ménage|TRÊS adultos/i);
    expect(biblePrompt("t", "", without, tagList)[1].content).toMatch(/"characters": 2 a /);
    expect(partPrompt(bible, without, 1, [], "")[1].content).not.toMatch(/Ménage:/);
  });

  it("partes: o bloco do ménage entra com a tag, com a gradação da intensidade e os atos a três", () => {
    for (const intensity of ["leve", "media", "intensa"] as const) {
      const user = partPrompt(bible, { ...withTag, intensity }, 1, [], "")[1].content;
      expect(user).toMatch(/Ménage: a cena íntima tem TRÊS adultos/);
      expect(user).toMatch(/consentimento de cada um é claro e contínuo/);
      expect(user).toContain("Sexo oral a três");
      expect(user).toContain("Revezando entre os três");
    }
    // a gradação continua a mesma: leve insinuada, intensa direta
    expect(partPrompt(bible, { ...withTag, intensity: "leve" }, 1, [], "")[1].content).toMatch(/INSINUADOS/);
    expect(partPrompt(bible, { ...withTag, intensity: "intensa" }, 1, [], "")[1].content).toMatch(/direta e coloquial/);
    expect(partPrompt(bible, withTag, 1, [], "")[0].content).toContain(SAFETY_RULES);
  });

  it("análise da cena: ménage usa as poses a três e pede os três em quadro; sem ménage, só as do casal", () => {
    const input = { paragraphs: ["a", "b"], characters: trio, setting: "Lisboa", intensity: "media" as const, maxEffects: 5, imageCount: 1 };
    const on = intimateScenePrompt({ ...input, menage: true })[1].content;
    expect(on).toContain("- trio_entwined:");
    expect(on).not.toContain("- spooning:");
    expect(on).toMatch(/TRÊS adultos da cena/);
    const off = intimateScenePrompt(input)[1].content;
    expect(off).not.toContain("trio_");
    expect(off).toContain("- spooning:");
    // o texto explícito continua fora do prompt de imagem
    expect(on).toMatch(/a ILUSTRAÇÃO não/);
    expect(on).toMatch(/SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos/);
  });
});

describe("atos a três", () => {
  it("catálogo: fora de ACTS/ACT_OPTIONS (seletor atual intacto); ids únicos e válidos para a validação do formulário", () => {
    expect(TRIO_ACTS.length).toBeGreaterThanOrEqual(5);
    for (const a of TRIO_ACTS) {
      expect(ACTS.map((x) => x.id)).not.toContain(a.id);
      expect(ACT_OPTIONS.map((x) => x.id)).not.toContain(a.id);
      expect(isActId(a.id)).toBe(true);
      expect(isTrioAct(a.id)).toBe(true);
      expect(getAct(a.id)).toBe(a);
      expect(TRIO_ACT_OPTIONS.map((x) => x.id)).toContain(a.id);
      // gradação: leve insinuada, média polida, intensa direta
      expect(a.text.leve).toMatch(/insinuad/i);
      expect(a.text.intensa).toMatch(/direta e coloquial/);
      expect(a.text.leve).not.toMatch(/\b(chup\w*|fod\w*|goz\w*|pau|buceta|bunda|peitos|gostosa)\b/i);
      // poses a três, que o sanitizador de imagem não altera
      expect(a.poses.length).toBeGreaterThan(0);
      for (const p of a.poses) {
        expect(isPoseId(p), `${a.id}→${p}`).toBe(true);
        expect(p.startsWith("trio_")).toBe(true);
        expect(sanitizeIntimateScene(poseDescription(p))).toBe(poseDescription(p));
      }
    }
    expect(new Set(TRIO_ACTS.map((a) => a.id)).size).toBe(TRIO_ACTS.length);
  });

  it("atos a três só valem com ménage: sem a tag são descartados; com a tag ficam", () => {
    expect(normalizeActs(["trio_oral", "missionario"], undefined, {})).toEqual(["missionario"]);
    expect(normalizeActs(["trio_oral", "missionario"], undefined, { menage: true })).toEqual(["trio_oral", "missionario"]);
    // só trio sem a tag: cai no padrão do casal (nunca vazio)
    expect(normalizeActs(["trio_oral"]).some(isTrioAct)).toBe(false);
  });

  it("defaultActs do ménage: 4 atos a três, o 1º sexo oral, sem repetir; o padrão do casal não muda", () => {
    for (let i = 0; i < 50; i++) {
      const acts = defaultActs(() => (i % 10) / 10, { menage: true });
      expect(acts).toHaveLength(4);
      expect(acts[0]).toBe("trio_oral");
      expect(new Set(acts).size).toBe(4);
      expect(acts.every(isTrioAct)).toBe(true);
    }
    expect(defaultActs(() => 0.3).some(isTrioAct)).toBe(false);
    expect(normalizeActs([], undefined, { menage: true }).every(isTrioAct)).toBe(true);
  });
});

describe("poses a três", () => {
  it("posesFor(3) só tem as trio_*; casal e sem número nunca recebem trio_*", () => {
    expect(posesFor(3).length).toBeGreaterThanOrEqual(5);
    expect(posesFor(3).every((p) => p.id.startsWith("trio_"))).toBe(true);
    expect(posesFor(4)).toEqual(posesFor(3));
    for (const n of [undefined, 1, 2]) expect(posesFor(n).some((p) => p.id.startsWith("trio_"))).toBe(false);
    expect(poseCatalogText(3)).toContain("- trio_shower:");
    expect(poseCatalogText()).not.toContain("trio_");
  });

  it("as descrições a três respeitam as regras: sem close, penetração, fluido, amarra, idade", () => {
    for (const p of INTIMATE_POSES.filter((x) => x.people === 3)) {
      expect(p.description).toMatch(/three adults/);
      expect(p.description, p.id).not.toMatch(/\b(rope|tied|bound|handcuff|restrain|penetrat|thrust|fluid|cum|close-?up|force|pain|cry|asleep|child|young|teen)\b/i);
    }
  });

  it("choosePoses com 3 pessoas: todas a três e diferentes; análise da cena com 3 participantes", () => {
    const out = choosePoses({ count: 3, people: 3, requested: ["trio_shower", "trio_shower", "spooning"] });
    expect(out.every((id) => id.startsWith("trio_"))).toBe(true);
    expect(new Set(out).size).toBe(3);
    const paragraphs = Array.from({ length: 20 }, (_, i) => `Parágrafo ${i}.`);
    const scene = normalizeIntimateAnalysis(
      { has_scene: true, start_paragraph: 8, end_paragraph: 16, participants: ["Helena", "Rafael", "Camila"], moments: [{ paragraph: 10, image_prompt: "three entwined", pose: "trio_sofa" }] },
      paragraphs,
      ["Helena", "Rafael", "Camila"],
      "media",
    );
    expect(scene.participants).toEqual(["Helena", "Rafael", "Camila"]);
    expect(scene.moments![0].pose).toBe("trio_sofa");
  });
});

describe("prompts de imagem com 3 participantes (sem texto explícito)", () => {
  const explicit = /\b(cock|dick|pussy|penetrat\w*|cum|semen|fluids?|oral sex|blowjob|close-?up of genitals|chup\w*|fod\w*|goz\w*|buceta|pau)\b/i;

  it("regras do ménage derivadas das originais: mesmas proibições, consentimento de todos", () => {
    expect(INTIMATE_RULES_TRIO).not.toBe(INTIMATE_RULES);
    expect(INTIMATE_RULES_TRIO).toMatch(/consent of all three/);
    expect(INTIMATE_RULES_TRIO).toMatch(/all three people stay in frame/);
    expect(INTIMATE_RULES_TRIO).toMatch(/over 21/);
    expect(INTIMATE_RULES_TRIO).toMatch(/no close-up of genitals, no penetration in the foreground, no bodily fluids/);
    expect(INTIMATE_RULES_TRIO).toMatch(/No violence, no restraints, no coercion/);
    expect(INTIMATE_EDIT_RULES_TRIO).toMatch(/consent of all three/);
    expect(INTIMATE_EDIT_RULES_TRIO).toMatch(/all three people in frame/);
    expect(INTIMATE_EDIT_RULES_TRIO).toMatch(/no penetration in the foreground, no bodily fluids/);
    expect(INTIMATE_EDIT_RULES_TRIO).toMatch(/no genital close-up/);
  });

  it("edição: três avatares (image 1/2/3), regras do ménage, pose a três, sanitizado", () => {
    const prompt = buildIntimateEditPrompt({
      scene: "three of them in bed, she gives oral sex while he thrusts, cum, close-up",
      pose: poseDescription("trio_entwined"),
      setting: "a hotel suite in Lisbon",
      subjects: trio,
      format: "wide",
    });
    expect(prompt).toMatch(/image 1: Helena, image 2: Rafael, image 3: Camila/);
    expect(prompt).toContain(INTIMATE_EDIT_RULES_TRIO);
    expect(prompt).toContain(poseDescription("trio_entwined"));
    expect(prompt).toMatch(/Helena: a clearly adult person, 32 years old/);
    expect(prompt).toMatch(/Camila: a clearly adult person, 29 years old/);
    expect(prompt.replace(INTIMATE_EDIT_RULES_TRIO, "")).not.toMatch(explicit);
  });

  it("do zero: três personagens, 'three adults', idade mínima 21, sem texto explícito", () => {
    const prompt = buildIntimatePrompt({
      scene: "three lovers, penetration close-up, fluids",
      pose: poseDescription("trio_shower"),
      subjects: [{ ...trio[0], age: 19 }, trio[1], trio[2]],
      format: "wide",
    });
    expect(prompt).toContain("all three adults in view");
    expect(prompt).toContain("Pose of the three adults");
    expect(prompt).toContain(INTIMATE_RULES_TRIO);
    expect(prompt).toMatch(/Helena: a clearly adult person, 21 years old/);
    expect(prompt).toMatch(/Camila: a clearly adult person, 29 years old/);
    expect(prompt.replace(INTIMATE_RULES_TRIO, "")).not.toMatch(/penetrat|fluids?|close-up/i);
    // casal continua igual
    expect(buildIntimatePrompt({ scene: "x", subjects: trio.slice(0, 2), format: "wide" })).toContain(INTIMATE_RULES);
  });
});

describe("custo com 3 imagens base", () => {
  it("3 imagens base: seedream-v4-edit (US$ 0,05 fixo) é o mais barato e aceita 3; estimativa igual à do casal", () => {
    expect(pickCheapestSeedream(3)).toBe("seedream-v4-edit");
    expect(imageUnitCostUsd("seedream-v4-edit", 3)).toBeCloseTo(0.05, 5);
    expect(imageUnitCostUsd("seedream-v5-5-edit", 3)).toBeGreaterThan(imageUnitCostUsd("seedream-v4-edit", 3));
    // Qwen de reserva: 0,05 + 3 imagens base
    expect(imageUnitCostUsd("qwen-image-3-pro-edit", 3)).toBeGreaterThan(imageUnitCostUsd("qwen-image-3-pro-edit", 2));
    expect(imageCostUsd("seedream-v4-edit", 4, 3)).toBeCloseTo(0.2, 5);
  });
});

describe("generateIntimateImage com 3 avatares", () => {
  const edit = vi.fn();
  const generate = vi.fn();
  beforeEach(async () => {
    edit.mockReset();
    generate.mockReset();
    vi.resetModules();
    vi.doMock("@/lib/venice/client", async () => {
      const real = await vi.importActual<typeof import("@/lib/venice/errors")>("@/lib/venice/errors");
      const { pickCheapestSeedream: pick } = await vi.importActual<typeof import("@/lib/ai/estimate")>("@/lib/ai/estimate");
      return {
        editImagesDetailed: edit,
        generateImageOnce: generate,
        veniceModels: { intimateEdit: (n: number) => pick(n), intimateImage: () => pick(0), imageFallback: () => "qwen-image-3-pro", imageFallbackEdit: () => "qwen-image-3-pro-edit" },
        VeniceBlurredError: real.VeniceBlurredError,
        VeniceBlockedError: real.VeniceBlockedError,
        VeniceError: real.VeniceError,
      };
    });
  });
  afterEach(() => vi.doUnmock("@/lib/venice/client"));

  const img = { base64: "AAAA", mime: "image/png" };
  const req = { scene: "three lovers", pose: poseDescription("trio_entwined"), setting: "inn", subjects: trio, format: "wide" as const };

  it("edita a partir dos 3 avatares no seedream-v4-edit; a referência de pose não entra (limite de 3 imagens base)", async () => {
    edit.mockResolvedValue({ images: [img], billed: 1, model: "seedream-v4-edit" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B", "C"], poseReference: "REF" });
    expect(out).toMatchObject({ model: "seedream-v4-edit", mode: "edit", fallback: false, poseReferenceUsed: false });
    expect(out.costUsd).toBeCloseTo(0.05, 5);
    const arg = edit.mock.calls[0][0];
    expect(arg.images).toEqual(["A", "B", "C"]);
    expect(arg.prompt).toMatch(/image 3: Camila/);
    expect(arg.prompt).not.toMatch(/pose reference/i);
    expect(arg.prompt).toContain(INTIMATE_EDIT_RULES_TRIO);
  });

  it("participante com menos de 21 anos (ou idade desconhecida): sem avatar, gera do zero (regra de idade inalterada)", async () => {
    generate.mockResolvedValue({ images: [img], billed: 1, model: "seedream-v5-5" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    const young = [trio[0], { ...trio[1], age: 20 }, trio[2]];
    const out = await generateIntimateImage({ ...req, subjects: young, avatars: ["A", "B", "C"] });
    expect(out).toMatchObject({ mode: "generate", scratchReason: "age", model: "seedream-v5-5" });
    expect(edit).not.toHaveBeenCalled();
    expect(generate.mock.calls[0][0]).toContain("Pose of the three adults");
    const unknown = await generateIntimateImage({ ...req, subjects: [trio[0], trio[1], { ...trio[2], age: null }], avatars: ["A", "B", "C"] });
    expect(unknown.scratchReason).toBe("age");
  });

  it("falta o avatar de um dos três: gera do zero; Seedream bloqueado cai no Qwen Image 3 Pro Edit com os 3 avatares", async () => {
    generate.mockResolvedValue({ images: [img], billed: 1, model: "seedream-v5-5" });
    const { generateIntimateImage } = await import("@/lib/ai/intimate-image");
    expect((await generateIntimateImage({ ...req, avatars: ["A", "B"] })).scratchReason).toBe("no_avatar");
    const E = await import("@/lib/venice/errors");
    edit.mockReset();
    edit.mockRejectedValueOnce(new E.VeniceBlockedError("bloqueada")).mockResolvedValueOnce({ images: [img], billed: 1, model: "qwen-image-3-pro-edit" });
    const out = await generateIntimateImage({ ...req, avatars: ["A", "B", "C"] });
    expect(out).toMatchObject({ model: "qwen-image-3-pro-edit", usedFallbackModel: true, fallbackReason: "blocked" });
    expect(edit.mock.calls[1][0].images).toEqual(["A", "B", "C"]);
  });
});

describe("constantes", () => {
  it("o ménage tem 3 adultos", () => {
    expect(MENAGE_PEOPLE).toBe(3);
  });
});
