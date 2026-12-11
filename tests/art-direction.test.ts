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
  sanitizeIntimateScene,
  INTIMATE_EDIT_AVOID,
  INTIMATE_EDIT_RULES,
  INTIMATE_GENERATION_EDIT_PROMPT_MAX,
  INTIMATE_ART_STYLE,
  INTIMATE_NEGATIVE_PROMPT,
  INTIMATE_RULES,
} from "@/lib/venice/intimate-prompt";
import { regenShotIndex } from "@/lib/ai/image-regen";
import { buildSceneLook } from "@/lib/ai/scene-look";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { buildEditImagePrompt } from "@/lib/ai/edit-image";
import { ADULT_FACES, ANATOMY_NATURAL, DESIRE_GAZE, GOUACHE_STYLE, PLEASURE_EXPRESSION } from "@/lib/ai/style-terms";

const cast = [
  { name: "Helena", visual: "adult woman, long dark hair, olive skin" },
  { name: "Rafael", visual: "adult man, short curly hair, brown eyes" },
];
const SANTOS = "sea-mist blues, oxidized rust, dull teal, sun-bleached cream, flat grey-white morning light off the water";
const OLD_LOOK = /digital painting|cinematic lighting|warm points of light|wine, plum, burnt rose/i;
const RAIN = "rainy night, cold blues with a single amber lamp glow";
/** O look antigo (pintura digital semi-realista de capa de romance / concept art) não pode mais aparecer em nenhum prompt. */
const OLD_STYLE = /semi-realistic digital painting|digital painting|mature (erotic )?romance|book-cover|cinematic concept art|concept art/i;
const POSITIVE_BAD_FACES = /big grin|laughing|wide open mouth|grimace|cartoon|pixar|disney|anime|chibi|children's book/i;

const lia = { kind: "individual" as const, name: "Lia", age: 29, visual: "curly hair" };
const couple2 = [{ name: "Helena", age: 30, visual: "dark hair" }, { name: "Rafael", age: 35, visual: "curly hair" }];
const shot = compositionFor(1, "intimate");

/** Um prompt de cada tipo de imagem das histórias (o Prazer Guiado não entra: segue arte de linha). */
const BY_KIND: Record<string, string> = {
  capa: buildCoverPrompt({ title: "T", brief: "b", tags: [] }),
  avatar: buildPortraitPrompt(lia),
  "avatar de casal": buildPortraitPrompt({ kind: "couple", name: "Casal", members: [{ name: "A", visual: "x", age: 30 }, { name: "B", visual: "y", age: 31 }] }),
  cena: sceneImagePrompt("two people at a crate", { characters: cast, setting: "Santos", art_direction: SANTOS }),
  "modo ouvir": sceneImagePrompt("x", { characters: cast, setting: "" }, "square", { mood: RAIN, shot: compositionFor(2) }),
  "íntima (do zero)": buildIntimatePrompt({ scene: "x", subjects: couple2, mood: RAIN, shot }),
  "íntima (edição dos avatares)": buildIntimateEditPrompt({ scene: "x", subjects: couple2, mood: RAIN, shot }),
  "editar imagem (comum)": buildEditImagePrompt({ instruction: "dress in red", intimate: false }),
  "editar imagem (íntima)": buildEditImagePrompt({ instruction: "warmer light", intimate: true }),
  "refazer (cena)": sceneImagePrompt("x", { characters: cast, setting: "" }, "wide", { shot: compositionFor(5), request: "warmer light" }),
  "refazer (íntima)": buildIntimatePrompt({ scene: "x", subjects: couple2, shot: compositionFor(7, "intimate"), request: "softer light" }),
};

describe("estilo: gouache editorial, um ilustrador só (sem aquarela, sem desenho animado, sem digital liso)", () => {
  it("o bloco de estilo traz a assinatura do gouache", () => {
    for (const re of [/^Gouache illustration/, /matte opaque pigment/, /layered opaque washes/, /visible dry-brush texture/, /subtle cold-press paper grain/, /softened edges around the hair/, /crisp edges on eyes and lips/, /painterly color blocking/, /warm window or lamp light with cool reflected shadows/, /semi-realistic adult faces/, /real skin texture, not plastic/, /never a photograph/]) {
      expect(GOUACHE_STYLE).toMatch(re);
    }
  });
  it.each(Object.entries(BY_KIND))("%s: tem o bloco único de gouache e nada do look antigo", (_kind, prompt) => {
    expect(prompt).toContain(GOUACHE_STYLE);
    expect(prompt).not.toMatch(OLD_STYLE);
  });
  it("o MESMO bloco logo depois da linha de formato em capa, avatar, cena, modo ouvir e íntima", () => {
    for (const kind of ["capa", "avatar", "avatar de casal", "cena", "modo ouvir", "íntima (do zero)", "refazer (cena)", "refazer (íntima)"]) {
      const at = BY_KIND[kind].indexOf(GOUACHE_STYLE);
      expect(at, kind).toBeGreaterThan(0);
      expect(at, kind).toBeLessThan(260);
    }
  });
  it("não existe mais a constante do look antigo e os negativos barram a aquarela transparente", () => {
    expect(PORTRAIT_STYLE).toContain(GOUACHE_STYLE);
    expect(INTIMATE_ART_STYLE).toContain(GOUACHE_STYLE);
    for (const n of [COVER_NEGATIVE_PROMPT, NATURAL_NEGATIVE, INTIMATE_NEGATIVE_PROMPT]) expect(n).toMatch(/watercolor/);
  });
  it("os positivos não citam desenho animado nem expressão exagerada (o modelo não entende negação): isso vai só no negativo", () => {
    for (const kind of ["capa", "avatar", "avatar de casal", "cena", "modo ouvir", "íntima (do zero)", "refazer (cena)", "refazer (íntima)"]) {
      expect(BY_KIND[kind], kind).not.toMatch(POSITIVE_BAD_FACES);
    }
  });
  it("negative prompts barram desenho animado, livro infantil, rosto fofo e expressão caricata (capa/avatar/cena e íntimas)", () => {
    for (const negative of [COVER_NEGATIVE_PROMPT, NATURAL_NEGATIVE, INTIMATE_NEGATIVE_PROMPT]) {
      for (const term of ["cartoon", "animated movie style", "3d animation", "pixar", "disney", "anime", "manga", "chibi", "children's book illustration", "storybook", "cute big eyes", "childlike face", "childlike", "round baby face", "exaggerated features", "caricature", "flat cel shading", "doll-like", "big grin", "laughing", "wide open mouth", "grimace", "exaggerated expression", "3d render"]) {
        expect(negative, term).toContain(term);
      }
    }
    // a edição não tem negative_prompt: a frase "Avoid" leva o equivalente
    for (const kind of ["íntima (edição dos avatares)", "editar imagem (comum)", "editar imagem (íntima)"]) {
      expect(BY_KIND[kind], kind).toMatch(/Avoid:[^.]*cartoon[^.]*anime[^.]*caricature[^.]*big grin[^.]*laughing[^.]*wide open mouth[^.]*grimace/);
    }
  });
  it("avatares seguem a mesma direção: rosto adulto realista e sensual, nunca fofo", () => {
    const portrait = buildPortraitPrompt(lia);
    expect(portrait).toContain(PORTRAIT_STYLE);
    expect(PORTRAIT_STYLE).toMatch(/clearly adult facial structure/);
    expect(PORTRAIT_STYLE).toContain(DESIRE_GAZE);
  });
  it("capa: sem texto escrito na imagem, no prompt e no negativo", () => {
    expect(BY_KIND.capa).toMatch(/No text anywhere in the image: no letters, no words, no title/);
    expect(COVER_NEGATIVE_PROMPT).toMatch(/text, letters, words, writing, title/);
  });
});

describe("rostos de adultos reais: desejo nas cenas comuns, prazer natural e sutil nas íntimas", () => {
  it("cenas não íntimas (capa, avatar, cena, modo ouvir): olhar de desejo e meio sorriso, nunca a expressão de prazer", () => {
    for (const kind of ["capa", "avatar", "avatar de casal", "cena", "modo ouvir", "refazer (cena)"]) {
      expect(BY_KIND[kind], kind).toContain(DESIRE_GAZE);
      expect(BY_KIND[kind], kind).not.toContain(PLEASURE_EXPRESSION);
    }
    expect(DESIRE_GAZE).toMatch(/lingering, direct gaze/);
    expect(DESIRE_GAZE).toMatch(/half-smile/);
  });
  it("íntimas (do zero, edição, refazer, editar): prazer sutil com olhos fechados, lábios entreabertos, testa franzida, maxilar solto, cabeça para trás", () => {
    for (const re of [/eyes closed or half-closed/, /lips slightly parted/, /faint furrow in the brow/, /relaxed jaw/, /head and neck tilted back/, /breath held/]) expect(PLEASURE_EXPRESSION).toMatch(re);
    for (const kind of ["íntima (do zero)", "íntima (edição dos avatares)", "refazer (íntima)"]) expect(BY_KIND[kind], kind).toContain(PLEASURE_EXPRESSION);
    expect(INTIMATE_ART_STYLE).toContain(PLEASURE_EXPRESSION);
  });
  it("rostos assimétricos, de traços finos e expressões naturais (late 20s a 40s)", () => {
    expect(ADULT_FACES).toMatch(/slightly asymmetrical adult faces with fine, mature features/);
    expect(ADULT_FACES).toMatch(/late twenties to forties/);
    expect(ADULT_FACES).toMatch(/subtle natural expressions/);
  });
  it("o negativo das íntimas barra riso, boca aberta, careta e caricatura", () => {
    for (const term of ["big grin", "laughing", "wide open mouth", "grimace", "exaggerated expression", "caricature", "anime", "childlike"]) expect(INTIMATE_NEGATIVE_PROMPT, term).toContain(term);
  });
});

describe("anatomia das íntimas: natural quando visível, genitais só incidentais e discretos (nunca o foco)", () => {
  const stripRules = (p: string) => p.replace(INTIMATE_RULES, "").replace(INTIMATE_EDIT_RULES, "").replace(INTIMATE_EDIT_AVOID, "");
  it("a frase de anatomia natural e discreta entra nas íntimas (geração e edição) e no editar imagem íntimo", () => {
    expect(ANATOMY_NATURAL).toBe("Natural, anatomically correct adult bodies; any visible anatomy rendered naturally and discreetly, never the focal point.");
    for (const kind of ["íntima (do zero)", "íntima (edição dos avatares)", "refazer (íntima)", "editar imagem (íntima)"]) expect(BY_KIND[kind], kind).toContain(ANATOMY_NATURAL);
    expect(BY_KIND["cena"]).not.toContain(ANATOMY_NATURAL);
  });
  it("nenhum prompt íntimo tem close-up ou foco genital (fora das regras): nem com todos os enquadramentos", () => {
    for (const c of INTIMATE_COMPOSITIONS) {
      const gen = stripRules(buildIntimatePrompt({ scene: "the couple on a bed", pose: "side by side", subjects: couple2, shot: c, request: "warmer light" }));
      const edit = stripRules(buildIntimateEditPrompt({ scene: "the couple on a bed", pose: "side by side", subjects: couple2, shot: c, request: "warmer light" }));
      for (const p of [gen, edit]) expect(p, c).not.toMatch(/close-?up|macro|genital|crotch|groin|focus on/i);
    }
    expect(stripRules(BY_KIND["editar imagem (íntima)"])).not.toMatch(/close-?up|genital|crotch/i);
  });
  it("as regras dizem: incidental e discreto, câmera nunca direcionada, sem close, sem destaque de luz/cor, sem penetração em primeiro plano, sem fluidos", () => {
    expect(INTIMATE_RULES).toMatch(/anatomy may appear incidentally and discreetly, never as the focus/);
    expect(INTIMATE_RULES).toMatch(/no close-up of genitals, no penetration in the foreground, no bodily fluids/);
    expect(INTIMATE_RULES).toMatch(/camera is never aimed at the genitals \(no highlight by light or color, no framing that centers them\)/);
    expect(INTIMATE_EDIT_RULES).toMatch(/only incidental and discreet, never the focal point/);
    expect(INTIMATE_EDIT_RULES).toMatch(/no genital close-up, no framing that centers it, no highlight by light or color/);
    expect(INTIMATE_EDIT_RULES).toMatch(/no penetration in the foreground, no bodily fluids/);
  });
  it("o negativo mantém close/foco genital, penetração em primeiro plano e fluidos; não apaga a anatomia (sem 'genitals' nem 'explicit anatomy' soltos)", () => {
    for (const term of ["close-up of genitals", "genital close-up", "genital focus", "penetration in foreground", "fluids", "bodily fluids", "extreme close-up", "macro"]) expect(INTIMATE_NEGATIVE_PROMPT, term).toContain(term);
    expect(INTIMATE_NEGATIVE_PROMPT).not.toMatch(/(^|, )(genitals|explicit anatomy)(,|$)/);
    for (const term of ["smooth featureless crotch", "painted-over censorship", "fused limbs"]) {
      expect(INTIMATE_NEGATIVE_PROMPT, term).toContain(term);
      expect(INTIMATE_EDIT_AVOID, term).toContain(term);
    }
  });
  it("capa continua sem nudez explícita: o negativo da capa mantém 'explicit nudity' e 'genitals' e a capa não tem a frase de anatomia", () => {
    expect(COVER_NEGATIVE_PROMPT).toMatch(/explicit nudity, genitals/);
    expect(BY_KIND.capa).toMatch(/no explicit nudity/);
    expect(BY_KIND.capa).not.toContain(ANATOMY_NATURAL);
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
  it("íntimas: pelo menos 8 ângulos, de câmera realmente diferentes, sem nenhum focado ou cortado em genitais", () => {
    expect(INTIMATE_COMPOSITIONS.length).toBeGreaterThanOrEqual(8);
    expect(new Set(INTIMATE_COMPOSITIONS).size).toBe(INTIMATE_COMPOSITIONS.length);
    const all = INTIMATE_COMPOSITIONS.join(" | ");
    for (const re of [/from behind her/, /from behind him/, /high angle[^|]*plongée/, /low angle[^|]*contre-plongée/, /profile/, /both faces and shoulders/, /whole bedroom/, /diagonal/, /foot of the bed/, /reflection in a mirror or a rain-streaked window/]) expect(all).toMatch(re);
    for (const c of INTIMATE_COMPOSITIONS) {
      // o casal permanece legível; nada de close/macro de corpo, nem foco/corte em genitais (o "tight framing" é só de rostos e ombros)
      expect(c).toMatch(/couple|faces|face/);
      expect(c).not.toMatch(/close-?up|macro|detail of|genital|crotch|groin|hips|thigh/i);
      // o sanitizador do prompt não pode alterar o enquadramento (senão o teste de "vai no prompt" quebraria em silêncio)
      expect(sanitizeIntimateScene(c)).toBe(c);
    }
  });
  it("íntimas: o sorteio usa todos os ângulos antes de repetir e nunca repete o da imagem anterior", () => {
    const L = INTIMATE_COMPOSITIONS.length;
    for (const seed of [0, 3, 17]) {
      expect(new Set(Array.from({ length: L }, (_, i) => compositionFor(i, "intimate", seed))).size).toBe(L);
    }
    // refazer (regenShotIndex: posição + salt): salts seguidos nunca dão o mesmo ângulo para a mesma imagem
    for (let order = 0; order < 12; order++) {
      for (let salt = 1; salt < 40; salt++) {
        expect(compositionFor(regenShotIndex(order, salt + 1), "intimate", 4)).not.toBe(compositionFor(regenShotIndex(order, salt), "intimate", 4));
      }
    }
  });
});

describe("imperfeição natural / prompt negativo", () => {
  it("prompts pedem pele com textura e sem aspecto plástico", () => {
    expect(sceneImagePrompt("x", { characters: cast, setting: "" })).toMatch(/skin with real texture[^.]*no plastic/i);
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toMatch(/no plastic/i);
    expect(buildIntimatePrompt({ scene: "x", subjects: [] })).toMatch(/no plastic/i);
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [] })).toMatch(/not plastic/i);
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
    expect(full).toMatch(/incidentally and discreetly, never as the focus/);
    expect(full).toMatch(/over 21/);
    expect(full).toMatch(/Helena: a clearly adult person, 21 years old/);
    const moment = full.split("Moment:")[1] ?? "";
    expect(moment).not.toMatch(/fuck|penetrat|\bcum\b|chup|teen/i);
    const edit = buildIntimateEditPrompt({ scene: nasty, subjects, palette: SANTOS, shot: compositionFor(0, "intimate") });
    expect(edit).toContain(INTIMATE_EDIT_RULES);
    expect(edit.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    const tight = buildIntimateEditPrompt({ scene: nasty.repeat(30), setting: nasty.repeat(30), subjects, palette: "x ".repeat(300), shot: compositionFor(1, "intimate") }, INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(tight.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(tight).toContain(INTIMATE_EDIT_RULES);
  });
  it("SAFETY_RULES intactas", () => {
    expect(SAFETY_RULES).toMatch(/18 anos ou mais/);
    expect(SAFETY_RULES).toMatch(/consensual/);
    expect(SAFETY_RULES).toMatch(/pessoas reais/);
  });
});

describe("conceito da capa (variedade)", () => {
  it("sorteia o tipo de forma determinística e respeita o tipo a evitar", async () => {
    const { coverKindFor, COVER_KINDS, coverConceptRule } = await import("@/lib/ai/prompts");
    expect(coverKindFor("a|b").id).toBe(coverKindFor("a|b").id);
    const ids = new Set(Array.from({ length: 60 }, (_, i) => coverKindFor(`tema ${i}`).id));
    expect(ids.size).toBeGreaterThanOrEqual(4);
    for (const k of COVER_KINDS) expect(coverKindFor("x", k.id).id).not.toBe(k.id);
    expect(coverConceptRule("x")).toMatch(/Tipo de composição da capa/);
  });

  it("a bíblia pede conceito específico e proíbe casal abraçado como padrão", async () => {
    const { biblePrompt } = await import("@/lib/ai/prompts");
    const msgs = biblePrompt("Tema", "Contexto", { parts: 2, wordsPerPart: 800, targetMinutes: 10, intensity: "leve" } as never, ["leve"]);
    const user = msgs[1].content;
    expect(user).toMatch(/CONCEITO da capa/);
    expect(user).toMatch(/PROIBIDO como padrão: "casal abraçado"/);
  });

  it("o prompt da capa usa o conceito, mantém as regras e não manda abraço por padrão", () => {
    const p = buildCoverPrompt({ title: "T", brief: "a brass key on a nightstand, Lisbon dusk", tags: [], palette: SANTOS });
    expect(p).toContain("Cover concept: a brass key on a nightstand");
    expect(p).toMatch(/Do NOT default to a couple embracing/);
    expect(p).toMatch(/No text anywhere in the image/);
    expect(p).toContain(SANTOS);
    expect(p).not.toMatch(/conveys intimacy and closeness/);
  });
});
