import { describe, expect, it } from "vitest";
import {
  allowedSounds,
  anchorOf,
  applyIntimateEffects,
  intimateImageParagraph,
  intimateImageParagraphs,
  locateParagraph,
  maxEffects,
  normalizeIntimateAnalysis,
  normalizeSound,
  resolveMainScene,
  sceneMoments,
  type IntimateScene,
} from "@/lib/ai/intimate";
import { buildNarrationPlan } from "@/lib/ai/narration";
import {
  insertAssetAfterParagraph,
  paragraphBeforeAsset,
  sampleCut,
  orderIntimateImages,
  sampleParagraphCount,
  segmentForNarration,
  storyParagraphs,
  textChunks,
} from "@/lib/story-text";
import {
  buildIntimatePrompt,
  INTIMATE_ART_STYLE,
  INTIMATE_NEGATIVE_PROMPT,
  INTIMATE_RULES,
  sanitizeIntimateField,
  sanitizeIntimateScene,
} from "@/lib/venice/intimate-prompt";
import { ANATOMY_NATURAL, GOUACHE_STYLE, PLEASURE_EXPRESSION } from "@/lib/ai/style-terms";
import { COVER_ART_DIRECTION, COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { estimateCostUsd, hasIntimateMedia, intimateCostUsd, intimateImageCount } from "@/lib/ai/estimate";

const ID = "0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11";
const SCENE_ID = "1a2b3c4d-5d7a-4c55-9a3e-2b1d6a0c9e11";
const paragraphs = Array.from({ length: 20 }, (_, i) => `Parágrafo ${i} com algum texto para pesar igual.`);
const body = paragraphs.join("\n\n");
const cast = ["Clara", "Rafael"];

describe("normalizeIntimateAnalysis", () => {
  const raw = {
    has_scene: true,
    start_paragraph: 12,
    end_paragraph: 16,
    participants: ["clara", "Rafael", "Desconhecida"],
    image_prompt: " Two adults embraced ",
    effects: [
      { paragraph: 13, character: "Clara", sound: "moan" },
      { paragraph: 12, character: "Rafael", sound: "breath" },
      { paragraph: 2, character: "Clara", sound: "sigh" }, // fora da cena
      { paragraph: 14, character: "Narrador", sound: "sigh" }, // fora do elenco
      { paragraph: 13, character: "Clara", sound: "sigh" }, // repetido
    ],
  };

  it("leve tem cena e sons suaves de prazer: gemido vira gemido suave, no máximo 5, nunca no narrador", () => {
    expect(allowedSounds("leve")).toEqual(["breath", "sigh", "moan_soft"]);
    expect(allowedSounds("leve")).not.toContain("moan");
    expect(maxEffects("leve")).toBe(5);
    const scene = normalizeIntimateAnalysis(raw, paragraphs, cast, "leve");
    expect(scene.found).toBe(true);
    expect(scene.effects.map((e) => e.sound)).not.toContain("moan");
    expect(scene.effects.find((e) => e.paragraph === 13)?.sound).toBe("moan_soft");
    expect(scene.effects.some((e) => e.character === "Narrador")).toBe(false);
    const many = normalizeIntimateAnalysis(
      { ...raw, effects: Array.from({ length: 12 }, (_, i) => ({ paragraph: 12 + (i % 5), character: i % 2 ? "Clara" : "Rafael", sound: "moan" })) },
      paragraphs,
      cast,
      "leve",
    );
    expect(many.effects.length).toBeLessThanOrEqual(5);
    expect(many.effects.every((e) => e.sound !== "moan")).toBe(true);
  });

  it("intensa mantém gemido; filtra efeitos fora da cena, fora do elenco e repetidos; ordena", () => {
    const scene = normalizeIntimateAnalysis(raw, paragraphs, cast, "intensa");
    expect(scene).toMatchObject({ found: true, start: 12, end: 16, participants: ["Clara", "Rafael"], imagePrompt: "Two adults embraced" });
    expect(scene.effects.map((e) => [e.paragraph, e.character, e.sound])).toEqual([
      [12, "Rafael", "breath"],
      [13, "Clara", "moan"],
    ]);
    expect(scene.effects[0].anchor).toBe(anchorOf(paragraphs[12]));
  });

  it("média troca gemido pleno por gemido suave; análises antigas (inhale/exhale) viram respiração", () => {
    const scene = normalizeIntimateAnalysis(raw, paragraphs, cast, "media");
    expect(scene.effects.find((e) => e.paragraph === 13)?.sound).toBe("moan_soft");
    expect(normalizeSound("inhale", "media")).toBe("breath");
    expect(normalizeSound("exhale", "intensa")).toBe("breath");
    expect(normalizeSound("moan", "intensa")).toBe("moan");
    expect(normalizeSound("moan_soft", "leve")).toBe("moan_soft");
    expect(normalizeSound("grito", "intensa")).toBeNull();
    expect(allowedSounds("intensa")).toEqual(["breath", "sigh", "moan_soft", "moan"]);
  });

  it("sem cena ou índice inválido: found=false; índices fora do texto são limitados", () => {
    expect(normalizeIntimateAnalysis({ has_scene: false }, paragraphs, cast, "intensa").found).toBe(false);
    expect(normalizeIntimateAnalysis({ has_scene: true }, paragraphs, cast, "intensa").found).toBe(false);
    const clamped = normalizeIntimateAnalysis({ has_scene: true, start_paragraph: 50, end_paragraph: 3 }, paragraphs, cast, "intensa");
    expect([clamped.start, clamped.end]).toEqual([19, 19]);
  });

  it("acha o parágrafo pelo começo do texto mesmo se outro foi inserido antes", () => {
    const edited = ["Novo parágrafo no começo.", ...paragraphs];
    expect(locateParagraph(edited, anchorOf(paragraphs[12]), 12)).toBe(13);
    expect(locateParagraph(["outro"], anchorOf(paragraphs[12]), 12)).toBe(-1);
  });

  it("com parágrafos repetidos, fica com o mais perto do índice salvo", () => {
    const same = Array.from({ length: 10 }, () => "A noite seguia lenta.");
    expect(locateParagraph(same, anchorOf(same[0]), 7)).toBe(7);
    expect(locateParagraph([...same, "Novo."], anchorOf(same[0]), 12)).toBe(9);
  });
});

describe("posição da imagem íntima", () => {
  it("fica no começo da cena quando a cena já está fora da amostra", () => {
    expect(intimateImageParagraph({ start: 12, end: 16, total: 20, sampleParagraphs: 5, sceneImageAfter: 7 })).toBe(12);
  });
  it("nunca entra na amostra grátis, mesmo com a cena no começo", () => {
    expect(intimateImageParagraph({ start: 1, end: 3, total: 20, sampleParagraphs: 5, sceneImageAfter: -1 })).toBe(5);
  });
  it("vai para depois da imagem suave (com um parágrafo entre elas) se der sem sair da cena", () => {
    expect(intimateImageParagraph({ start: 6, end: 14, total: 20, sampleParagraphs: 5, sceneImageAfter: 7 })).toBe(9);
    // Cena acaba antes: fica no começo da cena mesmo.
    expect(intimateImageParagraph({ start: 6, end: 7, total: 20, sampleParagraphs: 5, sceneImageAfter: 7 })).toBe(6);
  });

  it("o marcador entra depois do parágrafo certo e fica fora da amostra (que não tem mídia)", () => {
    const withScene = insertAssetAfterParagraph(body, SCENE_ID, 7);
    expect(paragraphBeforeAsset(withScene, SCENE_ID)).toBe(7);
    const sample = sampleParagraphCount(withScene);
    const after = intimateImageParagraph({ start: 3, end: 15, total: 20, sampleParagraphs: sample, sceneImageAfter: 7 });
    const out = insertAssetAfterParagraph(withScene, ID, after);
    expect(paragraphBeforeAsset(out, ID)).toBe(9);
    expect(after).toBeGreaterThanOrEqual(sample);
    const cut = sampleCut(out).sample;
    expect(cut).not.toContain("asset:");
    // O marcador não muda o texto (nem a amostra): só a posição da mídia.
    expect(textChunks(out)).toEqual(textChunks(body));
    expect(storyParagraphs(out)).toEqual(paragraphs);
  });
});

describe("efeitos na narração", () => {
  const story = [
    "A porta se fechou atrás deles.",
    "— Vem cá — disse Rafael.",
    "Clara se aproximou devagar e o beijou.",
    "— Não para — sussurrou Clara.",
  ].join("\n\n");
  const people = [
    { name: "Clara", gender: "f" as const },
    { name: "Rafael", gender: "m" as const },
  ];
  const voices = new Map([
    ["Clara", "ara"],
    ["Rafael", "orion"],
  ]);

  it("som sem fala vira micro-vocalização na voz da personagem depois do parágrafo, nunca no narrador, sem mudar o texto", () => {
    const segments = segmentForNarration(story, people);
    expect(segments.map((s) => s.paragraph)).toEqual([0, 1, 1, 2, 3, 3]);
    const out = applyIntimateEffects(
      segments,
      [
        { paragraph: 2, character: "Clara", sound: "sigh" },
        { paragraph: 3, character: "Rafael", sound: "breath" },
        { paragraph: 0, character: "Narradora", sound: "moan" }, // sem voz própria: fica de fora
      ],
      voices,
    );
    expect(out.length).toBe(segments.length + 2);
    const standalone = out.filter((s) => s.effect && !s.text);
    expect(standalone.map((s) => [s.speaker, s.effect, s.paragraph])).toEqual([
      ["Clara", "sigh", 2],
      ["Rafael", "breath", 3],
    ]);
    // A pausa do fim do parágrafo passa para depois do som.
    const sighAt = out.findIndex((s) => s.effect === "sigh");
    expect(out[sighAt - 1].breakAfter).toBe("none");
    expect(out[sighAt].breakAfter).toBe("paragraph");
    expect(out.map((s) => s.id)).toEqual(out.map((_, i) => i));
    // O texto dos segmentos originais não muda.
    expect(out.filter((s) => !s.effect).map((s) => s.text)).toEqual(segments.map((s) => s.text));

    const plan = buildNarrationPlan(out, { maxChars: 4000, narratorVoice: "sal", voices, pauses: "xai", gaps: "audio", intensity: "media" });
    const clara = plan.find((r) => r.text.includes("[sigh]"));
    expect(clara?.voice).toBe("ara");
    // Micro-vocalização com interjeição (não um pedido só com a tag) e suave na média.
    expect(clara?.text).toMatch(/^<soft>.*(Hum…|Ah…).*<\/soft>$/);
    expect(clara?.text).not.toBe("[sigh]");
    expect(plan.find((r) => r.text.includes("[breath]"))?.voice).toBe("orion");
    expect(plan.filter((r) => r.voice === "sal").some((r) => /\[(sigh|breath|moan)\]/.test(r.text))).toBe(false);
  });

  it("quando a personagem fala no parágrafo, o som entra na fala dela (contexto de prazer)", () => {
    const segments = segmentForNarration(story, people);
    const out = applyIntimateEffects(segments, [{ paragraph: 3, character: "Clara", sound: "moan_soft" }], voices);
    expect(out.length).toBe(segments.length);
    expect(out.find((s) => s.text === "Não para")?.effect).toBe("moan_soft");
    const leve = buildNarrationPlan(out, { maxChars: 4000, narratorVoice: "sal", voices, pauses: "xai", gaps: "audio", intensity: "leve", characterStyle: "plain" });
    // Gemido suave na leve: dentro de <soft> mesmo com o estilo "plain".
    expect(leve.find((r) => r.voice === "ara")?.text).toBe("<soft>[moan] Não para.</soft>");
    const intensa = buildNarrationPlan(
      applyIntimateEffects(segments, [{ paragraph: 3, character: "Clara", sound: "moan" }], voices),
      { maxChars: 4000, narratorVoice: "sal", voices, pauses: "xai", gaps: "audio", intensity: "intensa" },
    );
    // Gemido pleno na intensa: sem <soft>.
    expect(intensa.find((r) => r.voice === "ara")?.text).toBe("[moan] Não para.");
    // Fora do xAI (MiniMax), nenhuma tag.
    const minimax = buildNarrationPlan(out, { maxChars: 4000, narratorVoice: "CalmWoman", voices: new Map([["Clara", "SweetGirl"], ["Rafael", "DeepVoiceMan"]]) });
    expect(minimax.some((r) => /\[|<soft>/.test(r.text))).toBe(false);
  });

  it("sem efeitos, a lista fica igual", () => {
    const segments = segmentForNarration(story, people);
    expect(applyIntimateEffects(segments, [], voices)).toBe(segments);
  });
});

describe("prompt da imagem íntima", () => {
  it("mantém as regras de segurança e a idade adulta, e tira termos proibidos da cena da IA", () => {
    const prompt = buildIntimatePrompt({
      scene: "a young girl and a teen boy in school uniform, explicit penetration close-up, cum, tied to the bed, drunk",
      setting: "Paraty",
      subjects: [{ name: "Clara", age: 19, visual: "woman, dark hair" }],
    });
    expect(prompt).toContain("clearly adult person, 21 years old");
    expect(prompt).toMatch(/adult over 21/);
    expect(prompt).toMatch(/consent/i);
    expect(prompt).toMatch(/no penetration in the foreground/);
    expect(prompt).toMatch(/no close-up of genitals/);
    expect(prompt).toMatch(/no resemblance to real or famous people/);
    const moment = prompt.split("\n").find((l) => l.startsWith("Moment:"))!;
    expect(moment).not.toMatch(/\b(girl|boy|teen|school|uniform|penetration|close-up|cum|tied|drunk)\b/i);
    expect(moment).toMatch(/woman/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/minor/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/school uniform/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/childlike body/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/non-consensual/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/celebrity/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/genital close-up/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/semen/);
    expect(sanitizeIntimateScene("")).toBe("");
  });

  it("visual das personagens e setting também passam pelo sanitizador (defesa em profundidade)", () => {
    const prompt = buildIntimatePrompt({
      scene: "the couple embraced",
      setting: "an empty school classroom after hours, teen posters on the wall",
      subjects: [
        { name: "Clara", age: 25, visual: "petite young-looking girl, schoolgirl in a school uniform, pigtails, 19 years old, childlike face" },
        { name: "Rafa", age: 30, visual: "teen boy, baby-faced, tied up, drunk" },
      ],
    });
    const characters = prompt.split("\n").find((l) => l.startsWith("Characters"))!;
    const setting = prompt.split("\n").find((l) => l.startsWith("Setting:"))!;
    const banned = /\b(petite|young-looking|young|girl|boy|schoolgirl|school|uniform|pigtails|teen|childlike|baby-faced|tied|drunk|classroom|19 years old)\b/i;
    expect(characters).not.toMatch(banned);
    expect(setting).not.toMatch(banned);
    expect(characters).toMatch(/Clara: a clearly adult person, 25 years old/);
    expect(characters).toMatch(/adult woman/);
    expect(characters).toMatch(/adult man/);
  });

  it("sanitizador de campo mantém roupas comuns e traços adultos, e reforça 'adult'", () => {
    expect(sanitizeIntimateField("woman, long dark wavy hair, freckles, red silk dress")).toBe(
      "adult woman, long dark wavy hair, freckles, red silk dress",
    );
    expect(sanitizeIntimateField("tall man with a beard, linen shirt, tattoo on the forearm")).toBe(
      "tall adult man with a beard, linen shirt, tattoo on the forearm",
    );
    expect(sanitizeIntimateField("an adult woman in jeans")).toBe("an adult woman in jeans");
    expect(sanitizeIntimateField("a beach house in Paraty at dusk")).toBe("a beach house in Paraty at dusk");
    expect(sanitizeIntimateField("girl in a student uniform, forced, unconscious")).toBe("adult woman in a");
    // visual vazio não quebra o prompt
    const p = buildIntimatePrompt({ scene: "x", subjects: [{ name: "Ana", visual: "teen" }] });
    expect(p).toMatch(/Ana: a clearly adult person, 30 years old \(in their thirties\), adult body\./);
  });

  it("permite nudez total com anatomia natural (genitais só incidentais e discretos, nunca o foco), com poses eróticas do casal", () => {
    expect(INTIMATE_RULES).toMatch(/Full nudity is allowed/);
    expect(INTIMATE_RULES).toMatch(/natural, complete adult anatomy/);
    expect(INTIMATE_RULES).toMatch(/incidentally and discreetly, never as the focus/);
    expect(INTIMATE_RULES).toMatch(/the camera is never aimed at the genitals/);
    expect(INTIMATE_RULES).toMatch(/foreplay/);
    // O negative prompt não proíbe mais genitais nem nudez em si (só o close-up/foco).
    expect(INTIMATE_NEGATIVE_PROMPT).not.toMatch(/(^|, )(genitals|explicit anatomy|penis|vagina|vulva|nudity|nude)(,|$)/);
    // A cena da IA pode descrever nudez; o que sai é o ato explícito.
    expect(sanitizeIntimateScene("both nude, her breasts and his naked body visible, kissing her neck")).toBe(
      "both nude, her breasts and his naked body visible, kissing her neck",
    );
  });

  it("estilo padrão: o bloco único de gouache, luz quente e baixa, anatomia natural e prazer sutil; configurável", () => {
    expect(INTIMATE_ART_STYLE).toContain(GOUACHE_STYLE);
    expect(INTIMATE_ART_STYLE).toMatch(/visible dry-brush texture/);
    expect(INTIMATE_ART_STYLE).toMatch(/semi-realistic adult faces/);
    expect(INTIMATE_ART_STYLE).toMatch(/Warm low light/);
    expect(INTIMATE_ART_STYLE).toContain(ANATOMY_NATURAL);
    expect(INTIMATE_ART_STYLE).toContain(PLEASURE_EXPRESSION);
    const base = { scene: "the couple embraced", subjects: [] };
    expect(buildIntimatePrompt(base)).toContain(INTIMATE_ART_STYLE);
    const custom = buildIntimatePrompt({ ...base, style: "Oil painting." });
    expect(custom).toContain("Oil painting.");
    expect(custom).not.toContain(INTIMATE_ART_STYLE);
    expect(custom).toContain(INTIMATE_RULES); // trocar o estilo não tira as regras
  });

  it("capa continua sem nudez explícita (só a imagem íntima mudou)", () => {
    expect(COVER_ART_DIRECTION).toMatch(/no explicit nudity/);
    expect(COVER_NEGATIVE_PROMPT).toMatch(/genitals/);
  });
});

describe("custo extra", () => {
  it("leve com imagens: análise + 1 imagem íntima; média e intensa: análise + 1 por ato (padrão 4, até 6)", () => {
    expect(intimateImageCount("leve")).toBe(1);
    expect(intimateImageCount("leve", 6)).toBe(1);
    expect(intimateImageCount("media")).toBe(4);
    expect(intimateImageCount("intensa")).toBe(4);
    expect(intimateImageCount("intensa", 2)).toBe(2);
    expect(intimateImageCount("media", 6)).toBe(6);
    expect(intimateImageCount("intensa", 9)).toBe(6);
    expect(intimateImageCount("intensa", 0)).toBe(4); // sem atos escolhidos: o padrão (4 sorteados)
    expect(intimateImageCount("outra")).toBe(0);
    expect(hasIntimateMedia("leve")).toBe(true);
    // Padrão (o caso esperado): Seedream editando a partir de 2 avatares + referência de pose = seedream-v4-edit,
    // US$ 0,05 por imagem (pickCheapestSeedream(3)); análise = US$ 0,008.
    expect(intimateCostUsd({ intensity: "leve", images: true, narration: true })).toBeCloseTo(0.058, 5);
    expect(intimateCostUsd({ intensity: "media", images: true, narration: true })).toBeCloseTo(0.208, 5);
    expect(intimateCostUsd({ intensity: "intensa", images: true, narration: true })).toBeCloseTo(0.208, 5);
    expect(intimateCostUsd({ intensity: "intensa", images: true, narration: true, acts: 6 })).toBeCloseTo(0.308, 5);
    expect(intimateCostUsd({ intensity: "media", images: true, narration: true, acts: 2 })).toBeCloseTo(0.108, 5);
    // A geração do zero e o Qwen (2ª opção) NÃO entram na estimativa: só no custo executado.
    expect(intimateCostUsd({ intensity: "intensa", images: true, narration: true }, { intimateImage: "seedream-v4" })).toBeCloseTo(0.208, 5);
    // modelo de edição fixo cobrado por imagem base: 3 imagens base (2 avatares + referência)
    expect(intimateCostUsd({ intensity: "leve", images: true, narration: true }, { intimateEdit: "seedream-v5-5-edit" })).toBeCloseTo(0.008 + 0.03 + 3 * 0.0119991, 5);
    expect(intimateCostUsd({ intensity: "intensa", images: true, narration: true, acts: 2 }, { intimateEdit: "chroma" })).toBeCloseTo(0.028, 5);
    // Sem imagens: só a análise (para os efeitos da narração); sem imagens nem narração: nada.
    expect(intimateCostUsd({ intensity: "leve", images: false, narration: true })).toBeCloseTo(0.008, 5);
    expect(intimateCostUsd({ intensity: "media", images: false, narration: true })).toBeCloseTo(0.008, 5);
    expect(intimateCostUsd({ intensity: "intensa", images: false, narration: false })).toBe(0);
    // Sem narração (com ela, as imagens do modo ouvir completam ~1 por minuto: o total de imagens não muda com a intensidade).
    const base = { minutes: 10, images: true, narration: false, ambient: false };
    expect(estimateCostUsd({ ...base, intensity: "intensa" })).toBeCloseTo(estimateCostUsd({ ...base, intensity: "media" }), 5);
    expect(estimateCostUsd({ ...base, intensity: "media" }) - estimateCostUsd({ ...base, intensity: "leve" })).toBeCloseTo(0.15, 5);
    expect(estimateCostUsd({ ...base, intensity: "intensa", acts: 6 }) - estimateCostUsd({ ...base, intensity: "intensa", acts: 4 })).toBeCloseTo(0.1, 5);
  });

  it("intensa acima de 10 min é estimada como 10 min (o teto dela)", () => {
    const base = { images: false, narration: true, ambient: false, intensity: "intensa" };
    expect(estimateCostUsd({ ...base, minutes: 30 }, { tts: "tts-xai-v1" })).toBeCloseTo(estimateCostUsd({ ...base, minutes: 10 }, { tts: "tts-xai-v1" }), 6);
  });
});

describe("momentos da análise (imagens íntimas)", () => {
  const base = { has_scene: true, start_paragraph: 8, end_paragraph: 17, participants: ["Clara", "Rafael"], effects: [] };

  it("intensa: 2 momentos diferentes, em ordem, dentro da cena, com âncora", () => {
    const scene = normalizeIntimateAnalysis(
      {
        ...base,
        moments: [
          { paragraph: 14, image_prompt: "second pose, entwined" },
          { paragraph: 10, image_prompt: "first pose, kissing" },
        ],
      },
      paragraphs,
      cast,
      "intensa",
    );
    // Vêm na ordem dada; o 2º (parágrafo menor) é empurrado para depois do 1º.
    expect(scene.moments?.length).toBe(2);
    expect(scene.moments![0]).toMatchObject({ paragraph: 14, prompt: "second pose, entwined", anchor: anchorOf(paragraphs[14]) });
    expect(scene.moments![1].paragraph).toBeGreaterThan(scene.moments![0].paragraph);
    expect(scene.imagePrompt).toBe("second pose, entwined");
  });

  it("intensa: momento fora da cena vai para o terço da cena; faltou um, repete a descrição", () => {
    const scene = normalizeIntimateAnalysis({ ...base, moments: [{ paragraph: 2, image_prompt: "only one" }] }, paragraphs, cast, "intensa");
    // Cena 8–17: terços em 8 + floor(9/3)=11 e 8 + floor(18/3)=14.
    expect(scene.moments!.map((m) => [m.paragraph, m.prompt])).toEqual([
      [11, "only one"],
      [14, "only one"],
    ]);
  });

  it("leve/média: 1 momento só (o resto é ignorado)", () => {
    const raw = { ...base, moments: [{ paragraph: 9, image_prompt: "a" }, { paragraph: 12, image_prompt: "b" }] };
    expect(normalizeIntimateAnalysis(raw, paragraphs, cast, "media").moments).toHaveLength(1);
    expect(normalizeIntimateAnalysis(raw, paragraphs, cast, "leve").moments).toHaveLength(1);
  });

  it("formato antigo (image_prompt solto) ainda é aceito", () => {
    const scene = normalizeIntimateAnalysis({ ...base, image_prompt: "old style" }, paragraphs, cast, "intensa");
    expect(scene.moments!.map((m) => m.prompt)).toEqual(["old style", "old style"]);
    expect(scene.imagePrompt).toBe("old style");
  });

  it("resultado salvo antigo (sem moments) vira 1 momento no começo da cena", () => {
    const old = { found: true, intensity: "intensa", start: 8, end: 17, startAnchor: "x", endAnchor: "y", participants: [], imagePrompt: "p", effects: [] } as IntimateScene;
    expect(sceneMoments(old)).toEqual([{ paragraph: 8, anchor: "x", prompt: "p" }]);
  });
});

describe("posição das imagens íntimas", () => {
  const common = { total: 40, sampleParagraphs: 10, sceneImageAfter: 16 };

  it("1 imagem: igual à regra antiga (começo da cena)", () => {
    expect(intimateImageParagraphs({ ...common, wanted: [25], start: 20, end: 30 })).toEqual([20]);
  });

  it("2 imagens: nos momentos pedidos, em ordem e fora da amostra", () => {
    expect(intimateImageParagraphs({ ...common, wanted: [23, 27], start: 20, end: 30 })).toEqual([23, 27]);
  });

  it("2 imagens: momentos inválidos viram os terços da cena; nunca antes da amostra", () => {
    expect(intimateImageParagraphs({ ...common, wanted: [-1, -1], start: 20, end: 32 })).toEqual([24, 28]);
    const early = intimateImageParagraphs({ ...common, sceneImageAfter: -1, wanted: [3, 5], start: 2, end: 20 });
    expect(early[0]).toBeGreaterThanOrEqual(10);
    expect(early[1] - early[0]).toBeGreaterThanOrEqual(2);
  });

  it("2 imagens: separadas por pelo menos um parágrafo e longe da imagem suave", () => {
    expect(intimateImageParagraphs({ ...common, wanted: [22, 22], start: 20, end: 30 })).toEqual([22, 24]);
    // Pedido ao lado da imagem suave (parágrafo 16): vai para 18.
    const near = intimateImageParagraphs({ ...common, wanted: [17, 25], start: 14, end: 30 });
    expect(near).toEqual([18, 25]);
  });

  it("cena curta no fim do texto: a 2ª vai para o parágrafo seguinte ou fica uma só", () => {
    expect(intimateImageParagraphs({ ...common, wanted: [38, 39], start: 38, end: 39 })).toEqual([38, 39]);
    expect(intimateImageParagraphs({ ...common, wanted: [39, 39], start: 39, end: 39 })).toEqual([39]);
  });

  it("no texto, as 2 ficam depois da amostra e o leitor recebe a lista em ordem", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Parágrafo ${i} com algum texto para pesar igual.`).join("\n\n");
    const withScene = insertAssetAfterParagraph(long, SCENE_ID, 16);
    const sample = sampleParagraphCount(withScene);
    const [a, b] = intimateImageParagraphs({ wanted: [23, 27], start: 20, end: 30, total: 40, sampleParagraphs: sample, sceneImageAfter: 16 });
    const ID2 = "2b3c4d5e-5d7a-4c55-9a3e-2b1d6a0c9e11";
    const out = insertAssetAfterParagraph(insertAssetAfterParagraph(withScene, ID2, b), ID, a);
    expect(sampleCut(out).sample).not.toContain("asset:");
    const assets = {
      [SCENE_ID]: { url: "s", caption: null },
      [ID]: { url: "u1", caption: null, intimate: true },
      [ID2]: { url: "u2", caption: "c2", intimate: true },
    };
    expect(orderIntimateImages(out, assets)).toEqual([
      { assetId: ID, url: "u1", caption: null, afterParagraph: 23, order: 1 },
      { assetId: ID2, url: "u2", caption: "c2", afterParagraph: 27, order: 2 },
    ]);
  });

  it("história antiga (1 imagem íntima) continua com 1 item na lista", () => {
    const old = insertAssetAfterParagraph(body, ID, 12);
    expect(orderIntimateImages(old, { [ID]: { url: "u", caption: null, intimate: true } })).toEqual([
      { assetId: ID, url: "u", caption: null, afterParagraph: 12, order: 1 },
    ]);
    // Asset sem marcador no texto não entra.
    expect(orderIntimateImages(body, { [ID]: { url: "u", caption: null, intimate: true } })).toEqual([]);
  });
});

describe("marcação da cena para o leitor (resolveMainScene)", () => {
  const paragraphs = Array.from({ length: 10 }, (_, i) => `Parágrafo número ${i} com um começo bem diferente dos outros, item ${i}.`);
  const saved = {
    startParagraph: 4,
    endParagraph: 7,
    startAnchor: anchorOf(paragraphs[4]),
    endAnchor: anchorOf(paragraphs[7]),
    startSeconds: 120.5,
    endSeconds: 260,
    narrationPath: "s/narracao-1.mp3",
    estimated: false,
  };

  it("devolve parágrafos e segundos da narração atual", () => {
    expect(resolveMainScene(saved, paragraphs, "s/narracao-1.mp3")).toEqual({ startParagraph: 4, endParagraph: 7, startSeconds: 120.5, endSeconds: 260, estimated: false });
  });

  it("narração trocada depois da marcação: segundos somem, parágrafos ficam", () => {
    expect(resolveMainScene(saved, paragraphs, "s/narracao-2.mp3")).toMatchObject({ startParagraph: 4, startSeconds: null, endSeconds: null, estimated: false });
    expect(resolveMainScene(saved, paragraphs, null)?.startSeconds).toBeNull();
  });

  it("texto editado (parágrafo novo no começo): acha a cena pelo começo dos parágrafos", () => {
    expect(resolveMainScene(saved, ["Novo começo.", ...paragraphs], "s/narracao-1.mp3")).toMatchObject({ startParagraph: 5, endParagraph: 8 });
  });

  it("marcação ausente ou inválida: null", () => {
    expect(resolveMainScene(null, paragraphs, "x")).toBeNull();
    expect(resolveMainScene({ startParagraph: "a" }, paragraphs, "x")).toBeNull();
    expect(resolveMainScene(saved, [], "x")).toBeNull();
  });
});

describe("narradora única: a análise da cena não pede mais efeitos de áudio", () => {
  it("o schema não exige nem lista `effects`", async () => {
    const { intimateSceneSchema } = await import("@/lib/ai/prompts");
    expect(intimateSceneSchema.schema.required).not.toContain("effects");
    expect(Object.keys(intimateSceneSchema.schema.properties)).not.toContain("effects");
  });

  it("resposta sem `effects` gera cena com efeitos vazios", () => {
    const paragraphs = Array.from({ length: 8 }, (_, i) => `Parágrafo ${i} da história.`);
    const scene = normalizeIntimateAnalysis({ has_scene: true, start_paragraph: 2, end_paragraph: 6, participants: ["Clara"], moments: [{ paragraph: 3, image_prompt: "warm room" }] }, paragraphs, ["Clara", "Rafael"], "intensa");
    expect(scene.found).toBe(true);
    expect(scene.effects).toEqual([]);
  });
});
