import { describe, expect, it } from "vitest";
import {
  INTIMATE_COMPOSITIONS,
  LEGACY_PALETTE,
  SCENE_COMPOSITIONS,
  cleanPalette,
  compositionFor,
  paletteSentence,
} from "@/lib/ai/art-direction";
import { sceneImagePrompt, bibleSchema, biblePrompt, partSchema, listenMomentsSchema, SAFETY_RULES, type GenerationSettings } from "@/lib/ai/prompts";
import { buildCoverPrompt, COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import {
  buildIntimateEditPrompt,
  buildIntimatePrompt,
  INTIMATE_EDIT_RULES,
  INTIMATE_GENERATION_EDIT_PROMPT_MAX,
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

describe("aquarela explícita no lugar do 'digital painting' genérico", () => {
  const scene = sceneImagePrompt("two people at a crate", { characters: cast, setting: "Santos", art_direction: SANTOS });
  it("cena: lavagens translúcidas, papel texturizado, bordas soltas, pigmento que sangra, pinceladas visíveis", () => {
    for (const re of [/watercolor/i, /translucent/i, /textured cold-press paper/i, /loose uneven edges/i, /bleeds/i, /visible brushstrokes/i]) expect(scene).toMatch(re);
    expect(scene).not.toMatch(OLD_LOOK);
  });
  it("vale para 16:9, 1:1, capa e avatar", () => {
    expect(sceneImagePrompt("x", { characters: cast, setting: "" }, "square")).toMatch(/watercolor/i);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toMatch(/watercolor/i);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).not.toMatch(/digital illustration|cinematic lighting/i);
    const portrait = buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "curly hair" });
    expect(portrait).toMatch(/watercolor/i);
    expect(portrait).not.toMatch(OLD_LOOK);
  });
  it("a íntima já era aquarela e continua", () => {
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toMatch(/watercolor and ink/i);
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
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [], palette: SANTOS })).toContain(SANTOS);
  });
  it("histórias antigas (sem paleta) caem na paleta antiga", () => {
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).toContain(LEGACY_PALETTE);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toContain(LEGACY_PALETTE);
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toContain("deep wine, plum and burnt-rose");
    expect(paletteSentence("")).toContain("wine");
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
