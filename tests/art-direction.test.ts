import { describe, expect, it } from "vitest";
import {
  INTIMATE_COMPOSITIONS,
  LEGACY_PALETTE,
  NATURAL_NEGATIVE,
  PORTRAIT_STYLE,
  SCENE_COMPOSITIONS,
  cleanMoodLight,
  cleanPalette,
  compositionFor,
  paletteSentence,
} from "@/lib/ai/art-direction";
import { sceneImagePrompt, bibleSchema, biblePrompt, partSchema, listenMomentsSchema, intimateSceneSchema, SAFETY_RULES, type GenerationSettings } from "@/lib/ai/prompts";
import { buildCoverPrompt, COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import {
  buildIntimateEditPrompt,
  buildIntimatePrompt,
  INTIMATE_EDIT_RULES,
  INTIMATE_GENERATION_EDIT_PROMPT_MAX,
  INTIMATE_ART_STYLE,
  INTIMATE_NEGATIVE_PROMPT,
  INTIMATE_RULES,
} from "@/lib/venice/intimate-prompt";
import { buildSceneLook } from "@/lib/ai/scene-look";
import { startGenerationSchema } from "@/lib/ai/generation-form";

const cast = [
  { name: "Helena", visual: "adult woman, long dark hair, olive skin" },
  { name: "Rafael", visual: "adult man, short curly hair, brown eyes" },
];
const SANTOS = "sea-mist blues, oxidized rust, dull teal, sun-bleached cream, flat grey-white morning light off the water";
const OLD_LOOK = /digital painting|cinematic lighting|warm points of light|wine, plum, burnt rose/i;
const WATERCOLOR = /watercolou?r|aquarel|textured cold-press paper|paper grain|pigment|\bwash(es)?\b|translucent/i;
const RAIN = "rainy night, cold blues with a single amber lamp glow";

describe("estilo: ilustração pintada semi-realista, adulta (sem aquarela, sem desenho animado)", () => {
  const scene = sceneImagePrompt("two people at a crate", { characters: cast, setting: "Santos", art_direction: SANTOS });
  it("cena: pintura digital semi-realista, proporções e rosto adultos realistas, pinceladas visíveis, luz cinematográfica; nada de aquarela", () => {
    for (const re of [/Semi-realistic digital painting/, /mature romance book-cover illustration/, /realistic adult proportions and facial anatomy/, /natural expressions/, /visible painterly brushwork/, /Cinematic lighting, soft shadows/]) expect(scene).toMatch(re);
    expect(scene).toMatch(/never photographic/);
    expect(scene).toMatch(/adult faces with mature features/);
    expect(scene).not.toMatch(WATERCOLOR);
  });
  it("o positivo não cita desenho animado (o modelo não entende negação): isso vai só no negative prompt", () => {
    for (const p of [scene, buildCoverPrompt({ title: "T", brief: "b", tags: [] }), buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "curly hair" }), buildIntimatePrompt({ scene: "x", subjects: [] })]) {
      expect(p).not.toMatch(/cartoon|pixar|disney|anime|chibi|children's book/i);
    }
  });
  it("negative prompts barram desenho animado, livro infantil e rosto fofo (capa/avatar/cena e íntimas), sem perder o 'never photographic'", () => {
    for (const negative of [COVER_NEGATIVE_PROMPT, NATURAL_NEGATIVE, INTIMATE_NEGATIVE_PROMPT]) {
      for (const term of ["cartoon", "animated movie style", "3d animation", "pixar", "disney", "anime", "manga", "chibi", "children's book illustration", "storybook", "cute big eyes", "childlike face", "round baby face", "exaggerated features", "caricature", "flat cel shading", "doll-like"]) {
        expect(negative, term).toContain(term);
      }
    }
    // a edição não tem negative_prompt: a frase "Avoid" leva o equivalente
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [] })).toMatch(/Avoid:[^.]*cartoon/);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [] })).toMatch(/never photographic/);
  });
  it("avatares seguem a mesma direção: rosto adulto realista, nunca fofo", () => {
    const portrait = buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "curly hair" });
    expect(portrait).toContain(PORTRAIT_STYLE);
    expect(PORTRAIT_STYLE).toMatch(/Semi-realistic digital painting/);
    expect(PORTRAIT_STYLE).toMatch(/clearly adult facial structure/);
  });
  it("vale para 16:9, 1:1, capa, avatar e íntimas (geração e edição); nenhuma menção a aquarela", () => {
    const prompts = [
      sceneImagePrompt("x", { characters: cast, setting: "" }),
      sceneImagePrompt("x", { characters: cast, setting: "" }, "square", { mood: RAIN }),
      buildCoverPrompt({ title: "T", brief: "b", tags: [] }),
      COVER_NEGATIVE_PROMPT,
      buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "curly hair" }),
      buildIntimatePrompt({ scene: "x", subjects: [], mood: RAIN }),
      buildIntimateEditPrompt({ scene: "x", subjects: [], mood: RAIN }),
      INTIMATE_NEGATIVE_PROMPT,
      INTIMATE_ART_STYLE,
    ];
    for (const p of prompts) expect(p).not.toMatch(WATERCOLOR);
    expect(sceneImagePrompt("x", { characters: cast, setting: "" }, "square")).toMatch(/Semi-realistic digital painting/);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toMatch(/Semi-realistic digital painting in the style of a mature romance book-cover illustration/);
    expect(buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "curly hair" })).toMatch(/Semi-realistic digital painting/);
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toMatch(/digital painting/i);
  });
  it("capa: sem texto escrito na imagem, no prompt e no negativo", () => {
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toMatch(/No text anywhere in the image: no letters, no words, no title/);
    expect(COVER_NEGATIVE_PROMPT).toMatch(/text, letters, words, writing, title/);
  });
});

describe("cor e luz por cena (mood_light)", () => {
  it("o mood_light entra na cena, com a paleta da história como base", () => {
    const prompt = sceneImagePrompt("x", { characters: cast, setting: "Paris", art_direction: SANTOS }, "wide", { mood: RAIN });
    expect(prompt).toContain(`Base palette of the story: ${SANTOS}; for this exact moment shift the colors and light to: ${RAIN}`);
    expect(prompt.indexOf("Base palette of the story")).toBeLessThan(prompt.indexOf(RAIN));
  });
  it("é sanitizado e limitado a ~120 caracteres", () => {
    expect(cleanMoodLight("  rainy night,\n cold blues. ")).toBe("rainy night, cold blues");
    expect(cleanMoodLight("x ".repeat(200)).length).toBeLessThanOrEqual(120);
    expect(cleanMoodLight("dusk light, a teen girl, cum")).not.toMatch(/teen|girl|\bcum\b/i);
    expect(cleanMoodLight(5)).toBe("");
    const look = buildSceneLook({ characters: ["Helena"], mood_light: "golden dusk, he fucks her, penetration, cum" }, cast, "");
    expect(look.mood).toMatch(/golden dusk/);
    expect(look.mood).not.toMatch(/fuck|penetrat|\bcum\b/i);
    expect(sceneImagePrompt("x", { characters: cast, setting: "" }, "wide", look)).not.toMatch(/fuck|penetrat|\bcum\b/i);
  });
  it("vale na íntima (geração e edição) e muda a luz padrão, sem perder luz baixa e quente", () => {
    const gen = buildIntimatePrompt({ scene: "x", subjects: [], palette: SANTOS, mood: RAIN });
    expect(gen).toContain(RAIN);
    expect(gen).toContain(SANTOS);
    expect(gen).toMatch(/Warm low light/);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [], palette: SANTOS, mood: RAIN })).toContain(RAIN);
    expect(buildIntimatePrompt({ scene: "x", subjects: [], mood: "a teen girl, cum, dusk" })).not.toMatch(/teen|\bcum\b/i);
  });
  it("sem mood_light cai na paleta da história; sem paleta, no padrão antigo", () => {
    const own = sceneImagePrompt("x", { characters: cast, setting: "", art_direction: SANTOS });
    expect(own).toContain(SANTOS);
    expect(own).not.toMatch(/for this exact moment/);
    const legacy = sceneImagePrompt("x", { characters: cast, setting: "" });
    expect(legacy).toContain(LEGACY_PALETTE);
    expect(legacy).not.toMatch(/for this exact moment/);
    expect(paletteSentence(SANTOS, "")).toBe(paletteSentence(SANTOS));
  });
  it("a análise pede mood_light nas partes, nos momentos do modo ouvir e na cena íntima", () => {
    expect(partSchema.schema.required).toContain("image_mood_light");
    expect(listenMomentsSchema.schema.properties.moments.items.required).toContain("mood_light");
    expect(intimateSceneSchema.schema.properties.moments.items.required).toContain("mood_light");
  });
});

describe("paleta por história", () => {
  it("a paleta da bíblia vai na cena, na capa e na íntima; a antiga some", () => {
    const scene = sceneImagePrompt("x", { characters: cast, setting: "Santos", art_direction: SANTOS });
    expect(scene).toContain(SANTOS);
    expect(scene).not.toContain("wine, plum");
    const cover = buildCoverPrompt({ title: "T", brief: "b", tags: [], palette: SANTOS });
    expect(cover).toContain(SANTOS);
    expect(cover).not.toContain("wine, plum");
    const intimate = buildIntimatePrompt({ scene: "x", subjects: [], palette: SANTOS });
    expect(intimate).toContain(SANTOS);
    expect(intimate).not.toContain("burnt-rose");
    expect(intimate).toMatch(/Warm low light/);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [], palette: SANTOS })).toContain(SANTOS);
  });
  it("histórias antigas (sem paleta) caem na paleta antiga", () => {
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).toContain(LEGACY_PALETTE);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toContain(LEGACY_PALETTE);
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toContain("deep wine, plum and burnt-rose");
    expect(paletteSentence("")).toContain("wine");
    expect(OLD_LOOK.test(paletteSentence(""))).toBe(true);
  });
  it("cleanPalette: uma linha, limite, sem termos proibidos", () => {
    expect(cleanPalette("  sea blues,\n rust.  ")).toBe("sea blues, rust");
    expect(cleanPalette("x ".repeat(500)).length).toBeLessThanOrEqual(320);
    expect(cleanPalette("rust and a young girl in a school uniform")).not.toMatch(/young|girl|school|uniform/i);
    expect(cleanPalette(7)).toBe("");
  });
  it("a bíblia pede a paleta; o editor pode fixar a da série; o schema exige o campo", () => {
    const settings = { targetMinutes: 10, parts: 1, wordsPerPart: 1500, intensity: "media" } as GenerationSettings;
    const [, user] = biblePrompt("tema qualquer longo", "", settings, ["x"]);
    expect(user.content).toContain('"art_direction"');
    expect(user.content).not.toContain("O editor JÁ definiu a direção de arte");
    const [, fixed] = biblePrompt("tema qualquer longo", "", { ...settings, artDirection: SANTOS }, ["x"]);
    expect(fixed.content).toContain(`O editor JÁ definiu a direção de arte`);
    expect(fixed.content).toContain(SANTOS);
    expect(bibleSchema.schema.required).toContain("art_direction");
  });
  it("formulário: campo opcional, limitado a 600 caracteres", () => {
    const base = { theme: "um tema com mais de dez", minutes: 10, intensity: "media" as const };
    expect(startGenerationSchema.parse(base).art_direction).toBe("");
    expect(startGenerationSchema.parse({ ...base, art_direction: ` ${SANTOS} ` }).art_direction).toBe(SANTOS);
    expect(startGenerationSchema.safeParse({ ...base, art_direction: "x".repeat(601) }).success).toBe(false);
  });
});

describe("objetos concretos da passagem", () => {
  it("props entram na cena (sanitizados) e vêm de partes e momentos; antigos seguem sem", () => {
    const look = buildSceneLook({ characters: ["Helena"], props: "a spiral notebook, chipped enamel mugs, steam in the pipes, a dildo" }, cast, "");
    expect(look.props).toMatch(/spiral notebook/);
    const prompt = sceneImagePrompt("x", { characters: cast, setting: "Santos" }, "wide", look);
    expect(prompt).toMatch(/Concrete objects in the scene[^:]*: a spiral notebook, chipped enamel mugs, steam in the pipes/);
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).not.toMatch(/Concrete objects/);
    expect(partSchema.schema.required).toContain("image_props");
    expect(listenMomentsSchema.schema.properties.moments.items.required).toContain("props");
  });
});

describe("composição e câmera", () => {
  it("determinística e nunca igual à imagem anterior (nem na volta da lista)", () => {
    for (const seed of [0, 1, 5, 123]) {
      for (const kind of ["scene", "intimate"] as const) {
        for (let i = 0; i < 40; i++) {
          expect(compositionFor(i, kind, seed)).toBe(compositionFor(i, kind, seed));
          expect(compositionFor(i + 1, kind, seed)).not.toBe(compositionFor(i, kind, seed));
        }
      }
    }
  });
  it("usa todos os enquadramentos de cena (close, plano aberto, ângulos, fora do centro)", () => {
    const used = new Set(Array.from({ length: SCENE_COMPOSITIONS.length }, (_, i) => compositionFor(i)));
    expect(used.size).toBe(SCENE_COMPOSITIONS.length);
    const all = SCENE_COMPOSITIONS.join(" | ");
    for (const re of [/close-up/, /wide establishing/, /low camera angle/, /high angle/, /off-center/]) expect(all).toMatch(re);
  });
  it("o enquadramento vai no prompt da cena e da íntima", () => {
    const shot = compositionFor(2);
    expect(sceneImagePrompt("x", { characters: cast, setting: "" }, "wide", { shot })).toContain(shot);
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).not.toMatch(/Composition and camera/);
    const ishot = compositionFor(1, "intimate");
    expect(buildIntimatePrompt({ scene: "x", subjects: [], shot: ishot })).toContain(ishot);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [], shot: ishot })).toContain(ishot);
  });
  it("íntimas: o casal inteiro sempre em quadro, sem close de corpo", () => {
    for (const c of INTIMATE_COMPOSITIONS) {
      expect(c).toMatch(/whole couple/);
      expect(c).not.toMatch(/close-?up|detail|macro/i);
    }
  });
});

describe("imperfeição natural / prompt negativo", () => {
  it("prompts pedem pele com textura e sem aspecto plástico", () => {
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).toMatch(/skin with real texture[^.]*no plastic/i);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toMatch(/no plastic/i);
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toMatch(/no plastic/i);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [] })).toMatch(/no plastic/i);
  });
  it("negative prompts (capa/cena/avatares e íntimas) bloqueiam o aspecto de render", () => {
    expect(COVER_NEGATIVE_PROMPT).toMatch(/plastic skin/);
    expect(COVER_NEGATIVE_PROMPT).toMatch(/airbrushed/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/plastic skin/);
    // as proteções antigas continuam
    expect(COVER_NEGATIVE_PROMPT).toMatch(/minors/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/schoolgirl/);
  });
});

describe("regras de segurança preservadas", () => {
  const nasty = "he fucks her, penetration, cum, close-up of genitals, a teen girl, ela chupa ele";
  it("cena: nenhum texto explícito vai ao prompt, nem pela paleta, objetos ou enquadramento", () => {
    const prompt = sceneImagePrompt(nasty, { characters: cast, setting: nasty, art_direction: `${SANTOS}, cum, a teen girl` }, "wide", {
      place: nasty,
      outfit: nasty,
      props: nasty,
      shot: "close-up on faces",
    });
    expect(prompt).not.toMatch(/fuck|penetrat|\bcum\b|chup|teen/i);
    expect(prompt).toMatch(/All characters are clearly adults/);
    expect(prompt).toMatch(/no explicit nudity/);
  });
  it("íntima: regras e negativo intactos com paleta e enquadramento", () => {
    const subjects = [{ name: "Helena", age: 19, visual: "dark hair" }, { name: "Rafael", age: 35, visual: "curly hair" }];
    const full = buildIntimatePrompt({ scene: nasty, subjects, palette: `${SANTOS}, cum`, shot: "extreme close-up of genitals" });
    expect(full).toContain(INTIMATE_RULES);
    expect(full).toMatch(/no close-up of genitals, no penetration in the foreground, no bodily fluids/);
    expect(full).toMatch(/over 21/);
    expect(full).toMatch(/Helena: a clearly adult person, 21 years old/);
    const moment = full.split("Moment:")[1] ?? "";
    expect(moment).not.toMatch(/fuck|penetrat|\bcum\b|chup|teen/i);
    const edit = buildIntimateEditPrompt({ scene: nasty, subjects, palette: SANTOS, shot: compositionFor(0, "intimate") });
    expect(edit).toContain(INTIMATE_EDIT_RULES);
    expect(edit.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    const tight = buildIntimateEditPrompt({ scene: nasty.repeat(30), setting: nasty.repeat(30), subjects, palette: "x ".repeat(300), shot: compositionFor(1, "intimate") }, 1500);
    expect(tight.length).toBeLessThanOrEqual(1500);
    expect(tight).toContain(INTIMATE_EDIT_RULES);
  });
  it("SAFETY_RULES intactas", () => {
    expect(SAFETY_RULES).toMatch(/18 anos ou mais/);
    expect(SAFETY_RULES).toMatch(/consensual/);
    expect(SAFETY_RULES).toMatch(/pessoas reais/);
  });
});
