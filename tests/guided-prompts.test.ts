import { describe, expect, it } from "vitest";
import { ACTS_CONSENT, SAFETY_RULES } from "@/lib/ai/prompts";
import {
  buildGuidedActLinesPrompt,
  buildGuidedPoolLinesPrompt,
  GUIDED_LEVEL_STYLE,
  GUIDED_MAX_CHARS,
  GUIDED_MAX_SOUNDS,
  GUIDED_SAFETY,
  filterGuidedLevel,
  normalizeGuidedLine,
  violatesGuidedLevel,
  parseGuidedActLines,
  parseGuidedPoolLines,
} from "@/lib/guided/prompts";
import { GUIDED_ACT_NEGATIVE, GUIDED_ACT_STYLE, guidedActImagePrompt } from "@/lib/guided/image";
import { guidedTtsText } from "@/lib/guided/speech-text";
import { buildGuidedMusicPrompt, GUIDED_MUSIC_PRESETS } from "@/lib/guided/music";
import { MUSIC_PREFIX } from "@/lib/ai/music";
import { GUIDED_CATEGORIES, GUIDED_LINE_COUNTS, GUIDED_LINE_KINDS, GUIDED_PHASES, GUIDED_POOL_KINDS, GUIDED_RESTRICTIONS, GUIDED_TOYS } from "@/lib/guided/options";
import { guidedLinesPerCall } from "@/lib/guided/estimate";

const act = { name: "Oral nela na cadeira", phase: "ato" as const, description: "Ela sentada na cadeira, ele ajoelhado." };
const system = (p: { messages: { role: string; content: string }[] }) => p.messages.find((m) => m.role === "system")!.content;
const user = (p: { messages: { role: string; content: string }[] }) => p.messages.find((m) => m.role === "user")!.content;

describe("prompts das falas", () => {
  it("levam as regras de segurança dos contos, inteiras, e as do guiado", () => {
    for (const p of [buildGuidedActLinesPrompt({ act, level: 1 }), buildGuidedActLinesPrompt({ act, level: 2 }), buildGuidedPoolLinesPrompt({ level: 2 })]) {
      expect(system(p)).toContain(SAFETY_RULES);
      expect(system(p)).toContain(ACTS_CONSENT);
      expect(system(p)).toContain(GUIDED_SAFETY);
      expect(system(p)).toMatch(/pessoas reais/);
      expect(system(p)).toMatch(/coerção/);
    }
  });

  it("nível 1 pede sem baixo calão nem termo cru; nível 2 explícito com baixo calão", () => {
    const n1 = user(buildGuidedActLinesPrompt({ act, level: 1 }));
    const n2 = user(buildGuidedActLinesPrompt({ act, level: 2 }));
    expect(n1).toContain(GUIDED_LEVEL_STYLE[1]);
    expect(n1).toMatch(/SEM baixo calão/);
    expect(n1).not.toContain(GUIDED_LEVEL_STYLE[2]);
    expect(n2).toContain(GUIDED_LEVEL_STYLE[2]);
    expect(n2).toMatch(/baixo calão/);
  });

  it("pede as quantidades do plano e as marcas de voz", () => {
    const a = buildGuidedActLinesPrompt({ act, level: 1 });
    expect(user(a)).toContain(`EXATAMENTE ${GUIDED_LINE_COUNTS.act.instrucao}`);
    expect(user(a)).toContain(`EXATAMENTE ${GUIDED_LINE_COUNTS.act.incentivo}`);
    expect(system(a)).toMatch(/\[breath\][\s\S]*\[sigh\][\s\S]*\[moan\][\s\S]*\[pause\]/);
    const pool = buildGuidedPoolLinesPrompt({ level: 1 });
    const schema = pool.jsonSchema.schema as { properties: { toys: { required: string[] } } };
    expect(schema.properties.toys.required).toEqual(GUIDED_TOYS.map((t) => t.id));
  });
});

describe("ato final (Prazer Guiado)", () => {
  const finale = { name: "Ele goza na boca dela", phase: "final" as const, description: "Ela ajoelhada, ele de pé à frente." };

  it("o prompt do ato final conduz ao clímax e ao relaxamento, sem despedida; as regras de segurança seguem inteiras", () => {
    for (const level of [1, 2] as const) {
      const p = buildGuidedActLinesPrompt({ act: finale, level });
      expect(user(p)).toContain("ATO FINAL");
      expect(user(p)).toMatch(/clímax/);
      expect(user(p)).toMatch(/relaxamento|relaxando/);
      expect(user(p)).toMatch(/NÃO se despeça/);
      expect(user(p)).toContain(GUIDED_LEVEL_STYLE[level]);
      expect(system(p)).toContain(SAFETY_RULES);
      expect(system(p)).toContain(ACTS_CONSENT);
      expect(system(p)).toContain(GUIDED_SAFETY);
      expect(user(p)).toContain(`EXATAMENTE ${GUIDED_LINE_COUNTS.act.instrucao}`);
      expect(user(p)).toContain(`EXATAMENTE ${GUIDED_LINE_COUNTS.act.incentivo}`);
    }
    // Atos comuns e aquecimento não ganham o bloco do final.
    expect(user(buildGuidedActLinesPrompt({ act, level: 2 }))).not.toContain("ATO FINAL");
    expect(user(buildGuidedActLinesPrompt({ act: { ...act, phase: "aquecimento" }, level: 1 }))).not.toContain("ATO FINAL");
  });

  it("o banco geral não pede nem parseia mais `final` (tipo preservado só para linhas antigas)", () => {
    expect(GUIDED_POOL_KINDS).not.toContain("final");
    expect(GUIDED_LINE_KINDS).toContain("final");
    for (const level of [1, 2] as const) {
      const p = buildGuidedPoolLinesPrompt({ level });
      expect(user(p)).not.toContain('"finals"');
      expect((p.jsonSchema.schema as { properties: Record<string, unknown> }).properties).not.toHaveProperty("finals");
    }
    expect("final" in GUIDED_LINE_COUNTS.pool).toBe(false);
    expect(guidedLinesPerCall("pool")).toBe(GUIDED_LINE_COUNTS.pool.intro + GUIDED_LINE_COUNTS.pool.transicao + GUIDED_LINE_COUNTS.pool.brinquedo * GUIDED_TOYS.length + GUIDED_LINE_COUNTS.pool.continuar + GUIDED_LINE_COUNTS.pool.pular);
  });

  it("fase/categoria final existem e as restrições dos finais aparecem na tela de escolhas", () => {
    expect(GUIDED_PHASES).toContain("final");
    expect(GUIDED_CATEGORIES).toContain("final");
    const ids = GUIDED_RESTRICTIONS.map((r) => r.id) as string[];
    expect(ids).toEqual(expect.arrayContaining(["gozar_na_boca", "gozar_nos_peitos"]));
    expect(ids).not.toContain("gozar_juntos"); // o "juntos" é o fallback: sem restrição
  });
});

describe("normalizeGuidedLine", () => {
  it("mantém as marcas aceitas, tira tags, marcas desconhecidas e aspas", () => {
    expect(normalizeGuidedLine('"<soft>Devagar… [BREATH] assim. [whisper] [pause] Isso.</soft>"', "incentivo")).toBe("Devagar… [breath] assim. [pause] Isso.");
  });
  it(`no máximo ${GUIDED_MAX_SOUNDS} sons por fala`, () => {
    const out = normalizeGuidedLine("[moan] Ah [sigh] isso [breath] assim [moan] mais.", "incentivo");
    expect(out.match(/\[(breath|sigh|moan)\]/g)).toHaveLength(GUIDED_MAX_SOUNDS);
  });
  it("corta no limite do tipo, em fim de frase", () => {
    const long = Array.from({ length: 40 }, (_, i) => `Frase número ${i}.`).join(" ");
    const out = normalizeGuidedLine(long, "incentivo");
    expect(out.length).toBeLessThanOrEqual(GUIDED_MAX_CHARS.incentivo);
    expect(out.endsWith(".")).toBe(true);
  });
  it("só marcas ou vazio vira vazio", () => {
    expect(normalizeGuidedLine("[moan] [pause]", "incentivo")).toBe("");
    expect(normalizeGuidedLine(42, "intro")).toBe("");
  });
  it("parse das falas: limpa, tira repetidas e ignora brinquedo desconhecido", () => {
    expect(parseGuidedActLines({ instructions: ["Sente.", "Sente."], encouragements: ["Isso."] }).map((l) => l.kind)).toEqual(["instrucao", "incentivo"]);
    const pool = parseGuidedPoolLines({ intros: ["Oi."], transitions: [], finals: ["Fim."], toys: { vibrador: ["Liga."], foguete: ["?"] } });
    // `finals` não vale mais: o final é um ato (falas do ato), não do banco geral.
    expect(pool.map((l) => [l.kind, l.toy])).toEqual([
      ["intro", null],
      ["brinquedo", "vibrador"],
    ]);
  });
});

describe("texto para o TTS", () => {
  it("xAI: em <soft> com as marcas; outros modelos sem marcas", () => {
    expect(guidedTtsText("Isso [breath] assim.", "tts-xai-v1")).toBe("<soft>Isso [breath] assim.</soft>");
    expect(guidedTtsText("Isso [breath] assim.", "tts-kokoro")).toBe("Isso assim.");
  });
});

describe("prompt da ilustração", () => {
  it("estilo fixo de arte de linha, rostos sem detalhe e sem genitália, sem texto", () => {
    const p = guidedActImagePrompt({ name: "Oral nela na cadeira", image_prompt: "woman seated on a chair leaning back, man kneeling in front of her with his head between her knees", furniture: ["cadeira"] });
    expect(p).toContain(GUIDED_ACT_STYLE);
    expect(p).toMatch(/line art/);
    expect(p).toMatch(/no facial detail/);
    expect(p).toMatch(/no genitals/);
    expect(p).toMatch(/No text/);
    expect(p).toContain("adult woman seated on a chair");
    expect(GUIDED_ACT_NEGATIVE).toMatch(/genitals/);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/child/);
  });
  it("sanitiza a pose: texto explícito e termos de menores/coerção não passam", () => {
    const p = guidedActImagePrompt({ name: "x", image_prompt: "a young teen girl doing a blowjob, he is fucking her pussy, cum, tied", furniture: [] });
    for (const bad of [/blowjob/i, /fuck/i, /pussy/i, /\bcum\b/i, /\bteen\b/i, /\byoung\b/i, /\btied\b/i, /\bgirl\b/i]) expect(p).not.toMatch(bad);
  });
  it("completa o móvel quando a pose não cita", () => {
    expect(guidedActImagePrompt({ name: "x", image_prompt: "woman and man embracing", furniture: ["mesa"] })).toContain("Furniture: a table.");
  });
});

describe("música", () => {
  it("5 estilos iniciais e o prefixo instrumental sempre primeiro", () => {
    expect(GUIDED_MUSIC_PRESETS).toHaveLength(5);
    for (const m of GUIDED_MUSIC_PRESETS) expect(buildGuidedMusicPrompt(m.prompt).startsWith(MUSIC_PREFIX)).toBe(true);
  });
});

describe("filtro do nível 1", () => {
  it("pega baixo calão e termo anatômico cru, com acento, maiúscula e marca de voz no meio", () => {
    for (const bad of ["Chupa ela devagar.", "Mete fundo, [breath] assim.", "Sinta o PAU dele.", "A buceta dela pede mais.", "Toque o clitóris dela.", "Ele vai te foder.", "Que porra gostosa.", "Beija o pênis dele."]) {
      expect(violatesGuidedLevel(bad, 1)).toBe(true);
    }
  });
  it("deixa passar o tom sensual do nível 1 (sem falso positivo em palavras parecidas)", () => {
    for (const ok of ["Desça beijando até entre as coxas dela.", "Encaixem os corpos devagar.", "Que picante ver vocês assim.", "Puxe o cabelo dela com carinho.", "Metade do caminho, respirem juntos.", "Socorro, que delícia de assistir."]) {
      expect(violatesGuidedLevel(ok, 1)).toBe(false);
    }
  });
  it("termos crus novos: boquete, mamar/mamada, bunda, goza*, xana, tesão, gostosa", () => {
    for (const bad of ["Faz um boquete nele.", "Vai mamar devagar.", "Que mamada boa.", "Segure a bunda dela.", "Goza pra mim.", "Quando você gozar, avise.", "Ele está gozando.", "A xana dela.", "Que TESÃO ver vocês.", "Ela está gostosa assim.", "Que gostosinha."]) {
      expect(violatesGuidedLevel(bad, 1), bad).toBe(true);
    }
  });
  it("'rola' e 'mete' só barram no sentido cru; o resto do português passa", () => {
    for (const bad of ["Pegue a rola dele.", "Sua rola está dura.", "Mete nela devagar.", "Mete fundo.", "Mete tudo.", "Mete com força.", "Ele meteu fundo.", "Está metendo nela."]) {
      expect(violatesGuidedLevel(bad, 1), bad).toBe(true);
    }
    for (const ok of ["Agora rola por cima dele, bem devagar.", "Deixa rolar, sem pressa.", "Ela se mete com carinho no abraço.", "Metade do caminho.", "Gostoso de ver vocês juntinhos.", "A mama é delicada, toque com carinho.", "Respire, que o clima rola sozinho."]) {
      expect(violatesGuidedLevel(ok, 1), ok).toBe(false);
    }
  });
  it("nível 2 nunca é filtrado; filterGuidedLevel separa as aceitas das descartadas", () => {
    expect(violatesGuidedLevel("Chupa ela devagar.", 2)).toBe(false);
    const lines = [{ text: "Encaixem devagar." }, { text: "Mete fundo." }, { text: "Isso, assim." }];
    const { kept, rejected } = filterGuidedLevel(lines, 1);
    expect(kept.map((l) => l.text)).toEqual(["Encaixem devagar.", "Isso, assim."]);
    expect(rejected.map((l) => l.text)).toEqual(["Mete fundo."]);
    expect(filterGuidedLevel(lines, 2).rejected).toEqual([]);
  });
});
