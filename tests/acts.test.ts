import { describe, expect, it } from "vitest";
import {
  ACTS,
  ACT_OPTIONS,
  actForImage,
  actsForPart,
  DEFAULT_ACTS_COUNT,
  defaultActs,
  isActId,
  MAX_ACTS,
  normalizeActs,
  posesForAct,
  posesForActs,
  preferredPosesForImages,
} from "@/lib/ai/acts";
import { choosePoses, INTIMATE_POSES, isPoseId, pickPose } from "@/lib/ai/poses";
import { normalizeIntimateAnalysis } from "@/lib/ai/intimate";
import { normalizeListenMoments } from "@/lib/ai/listen";
import { biblePrompt, intimateScenePrompt, intimateSceneSchema, listenMomentsPrompt, partActsBlock, partPrompt, SAFETY_RULES, SCENE_STYLE, type Bible, type GenerationSettings } from "@/lib/ai/prompts";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

/** Gerador pseudoaleatório determinístico (mulberry32). */
const seeded = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const ORAL = ACTS.filter((a) => a.group === "oral").map((a) => a.id);

describe("catálogo de atos", () => {
  it("ids únicos, rótulo em português, grupo e versão por intensidade; poses existem no catálogo de poses", () => {
    expect(new Set(ACTS.map((a) => a.id)).size).toBe(ACTS.length);
    expect(ORAL.sort()).toEqual(["oral_69", "oral_ela", "oral_ele"]);
    for (const a of ACTS) {
      expect(["oral", "posicao"]).toContain(a.group);
      expect(a.label.length, a.id).toBeGreaterThan(1);
      for (const i of ["leve", "media", "intensa"] as const) expect(a.text[i].length, `${a.id}/${i}`).toBeGreaterThan(40);
      expect(a.poses.length, a.id).toBeGreaterThan(0);
      for (const p of a.poses) expect(isPoseId(p), `${a.id}→${p}`).toBe(true);
    }
    expect(ACTS.filter((a) => a.group === "posicao").length).toBeGreaterThanOrEqual(8);
  });

  it("ACT_OPTIONS expõe só id, rótulo e grupo (importável pelo formulário)", () => {
    expect(ACT_OPTIONS).toHaveLength(ACTS.length);
    for (const o of ACT_OPTIONS) expect(Object.keys(o).sort()).toEqual(["group", "id", "label"]);
  });

  it("a versão leve é insinuada: sem baixo calão e sem termos anatômicos; a intensa é direta", () => {
    const swear = /\b(chup\w*|fod\w*|foder|gozar|goz\w*|pau|buceta|boceta|bunda|peitos|gostosa|rebolando|quicando)\b/i;
    for (const a of ACTS) {
      expect(a.text.leve, a.id).not.toMatch(swear);
      expect(a.text.leve, a.id).toMatch(/insinuad/i);
      expect(a.text.intensa, a.id).toMatch(/direta e coloquial/);
    }
  });

  it("as poses dos atos passam limpas pelo sanitizador (oral nunca vira imagem com contato genital)", () => {
    for (const a of ACTS) for (const p of a.poses) {
      const d = INTIMATE_POSES.find((x) => x.id === p)!.description;
      expect(sanitizeIntimateScene(d), `${a.id}→${p}`).toBe(d);
    }
    for (const id of ORAL) expect(posesForAct(id)).not.toContain("astride_lying");
  });
});

describe("defaultActs", () => {
  it("4 itens, o 1º sempre sexo oral, sem repetição — em muitas sementes", () => {
    for (let seed = 1; seed <= 300; seed++) {
      const acts = defaultActs(seeded(seed));
      expect(acts).toHaveLength(DEFAULT_ACTS_COUNT);
      expect(ORAL).toContain(acts[0]);
      expect(new Set(acts).size).toBe(acts.length);
      expect(acts.every(isActId)).toBe(true);
    }
  });

  it("varia com o sorteio (não é sempre a mesma lista) e usa Math.random por padrão", () => {
    const seen = new Set(Array.from({ length: 50 }, (_, i) => defaultActs(seeded(i + 7)).join(",")));
    expect(seen.size).toBeGreaterThan(10);
    const first = new Set(Array.from({ length: 100 }, (_, i) => defaultActs(seeded(i * 31 + 3))[0]));
    expect(first.size).toBe(3); // os 3 de sexo oral aparecem como 1º
    const acts = defaultActs();
    expect(ORAL).toContain(acts[0]);
  });

  it("rand = 0.9999 e 0 (extremos) continuam válidos", () => {
    for (const r of [0, 0.9999999]) {
      const acts = defaultActs(() => r);
      expect(acts).toHaveLength(4);
      expect(new Set(acts).size).toBe(4);
      expect(ORAL).toContain(acts[0]);
    }
  });
});

describe("normalizeActs", () => {
  it("mantém a ordem, tira inválidos e repetidos", () => {
    expect(normalizeActs(["de_quatro", "xxx", "oral_69", "de_quatro", " em_pe "])).toEqual(["de_quatro", "oral_69", "em_pe"]);
  });

  it("limita ao máximo", () => {
    const all = ACTS.map((a) => a.id);
    expect(all.length).toBeGreaterThan(MAX_ACTS);
    expect(normalizeActs(all)).toEqual(all.slice(0, MAX_ACTS));
  });

  it("nunca devolve lista vazia: sem ids válidos vale o padrão (sempre começando por oral)", () => {
    for (const input of [undefined, null, [], ["lixo"], "lixo", 42, [1, 2], {}]) {
      const out = normalizeActs(input, seeded(5));
      expect(out.length).toBeGreaterThan(0);
      expect(ORAL).toContain(out[0]);
    }
    expect(normalizeActs("missionario")).toEqual(["missionario"]);
  });
});

describe("validação do formulário: campo acts", () => {
  const base = { theme: "Um reencontro em Paraty, dez anos depois.", minutes: "10", intensity: "media", castIds: [] };
  it("aceita ids do catálogo, vazio e ausente; recusa id desconhecido e lista grande demais", () => {
    expect(startGenerationSchema.safeParse({ ...base, acts: ["oral_ela", "missionario"] }).data?.acts).toEqual(["oral_ela", "missionario"]);
    expect(startGenerationSchema.safeParse(base).data?.acts).toEqual([]);
    const bad = startGenerationSchema.safeParse({ ...base, acts: ["oral_ela", "inventado"] });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0].message).toBe("Ato ou posição inválido.");
    const many = startGenerationSchema.safeParse({ ...base, acts: ACTS.slice(0, MAX_ACTS + 1).map((a) => a.id) });
    expect(many.success).toBe(false);
  });
});

describe("atos por parte do texto", () => {
  const acts = ["oral_ela", "de_quatro", "em_pe", "missionario"];
  it("uma parte só: todos, em ordem", () => {
    expect(actsForPart(acts, 1, 1, "intensa")).toEqual({ before: [], current: acts, after: [] });
  });
  it("cada ato cai em UMA parte só e a ordem se mantém (intensa e média)", () => {
    for (const intensity of ["leve", "media", "intensa"] as const) {
      for (const total of [2, 3, 5]) {
        const per = Array.from({ length: total }, (_, i) => actsForPart(acts, i + 1, total, intensity).current);
        expect(per.flat(), `${intensity}/${total}`).toEqual(acts);
      }
    }
  });
  it("intensa em 3 partes: a abertura (parte 1) não é toda cena; os atos ficam nas partes do meio/fim", () => {
    const p1 = actsForPart(acts, 1, 3, "intensa");
    expect(p1.after.length).toBeGreaterThan(0);
    expect(actsForPart(acts, 2, 3, "intensa").before).toEqual(p1.current);
  });
  it("sem atos: vazio", () => {
    expect(actsForPart([], 1, 2, "media")).toEqual({ before: [], current: [], after: [] });
  });
});

describe("mapeamento ato → pose das imagens", () => {
  it("posesForAct / posesForActs", () => {
    expect(posesForAct("de_quatro")).toEqual(["kneeling_behind", "window_from_behind"]);
    expect(posesForAct("inventado")).toEqual([]);
    expect(posesForActs(["oral_ela", "oral_ele"])).toEqual(["kisses_down_the_body", "leaning_over", "propped_on_elbow"]);
    expect(posesForActs(undefined)).toEqual([]);
  });

  it("actForImage acompanha a posição da imagem na cena (1 imagem = começo; 2 = ⅓ e ⅔)", () => {
    const acts = ["a", "b", "c", "d"];
    expect(actForImage(acts, 0, 1)).toBe("a");
    expect(actForImage(acts, 0, 2)).toBe("b");
    expect(actForImage(acts, 1, 2)).toBe("c");
    expect(actForImage([], 0, 1)).toBeUndefined();
  });

  it("preferredPosesForImages: o ato que a IA indicou vale; senão o da posição; sem atos, sem preferência", () => {
    const acts = ["oral_ela", "de_quatro", "em_pe", "missionario"];
    expect(preferredPosesForImages(undefined, 2)).toEqual([[], []]);
    expect(preferredPosesForImages(acts, 1)[0]).toEqual(posesForAct("oral_ela"));
    expect(preferredPosesForImages(acts, 2, ["em_pe", ""])).toEqual([posesForAct("em_pe"), posesForAct("em_pe")]);
    // ato fora da lista da história é ignorado
    expect(preferredPosesForImages(acts, 1, ["oral_69"])[0]).toEqual(posesForAct("oral_ela"));
  });

  it("pickPose com preferência: a pedida só vale se for das preferidas; senão a primeira preferida livre", () => {
    const prefs = posesForAct("de_quatro");
    expect(pickPose("spooning", [], 2, 0, prefs)).toBe(prefs[0]);
    expect(pickPose(prefs[1], [], 2, 0, prefs)).toBe(prefs[1]);
    expect(pickPose("spooning", [prefs[0]], 2, 0, prefs)).toBe(prefs[1]);
    // preferidas esgotadas: volta ao comportamento antigo (a pedida, se livre)
    expect(pickPose("spooning", prefs, 2, 0, prefs)).toBe("spooning");
    // sem preferência: igual a antes
    expect(pickPose("spooning", [], 2, 0)).toBe("spooning");
  });

  it("choosePoses respeita a preferência de cada imagem e continua sem repetir", () => {
    const poses = choosePoses({ count: 2, requested: ["spooning", "spooning"], preferred: [posesForAct("oral_ela"), posesForAct("de_quatro")] });
    expect(poses).toEqual([posesForAct("oral_ela")[0], posesForAct("de_quatro")[0]]);
  });

  it("análise da cena guarda os atos e escolhe poses coerentes (oral → pose artística, nunca contato)", () => {
    const paragraphs = Array.from({ length: 30 }, (_, i) => `Parágrafo ${i}`);
    const raw = {
      has_scene: true,
      start_paragraph: 10,
      end_paragraph: 28,
      participants: ["Helena", "Rafael"],
      moments: [
        { paragraph: 12, image_prompt: "a", act: "oral_ela", pose: "standing_embrace" },
        { paragraph: 22, image_prompt: "b", act: "de_quatro", pose: "" },
      ],
      effects: [],
    };
    const scene = normalizeIntimateAnalysis(raw, paragraphs, ["Helena", "Rafael"], "intensa", ["oral_ela", "de_quatro", "em_pe", "missionario"]);
    expect(scene.acts).toEqual(["oral_ela", "de_quatro", "em_pe", "missionario"]);
    // média e intensa: uma imagem por ato, na ordem dos atos (a IA mandou só 2 momentos; os outros caem no meio da cena)
    expect(scene.moments!.map((m) => m.act)).toEqual(["oral_ela", "de_quatro", "em_pe", "missionario"]);
    scene.moments!.forEach((m) => expect(posesForAct(m.act!)).toContain(m.pose));
    expect(scene.moments![0].paragraph).toBe(12);
    expect(scene.moments![1].paragraph).toBe(22);
    for (const m of scene.moments!) {
      expect(m.paragraph).toBeGreaterThanOrEqual(10);
      expect(m.paragraph).toBeLessThanOrEqual(28);
    }
    const ps = scene.moments!.map((m) => m.paragraph);
    expect(new Set(ps).size).toBe(ps.length);
    // sem atos: comportamento atual (pose da IA), sem campo `acts`
    const old = normalizeIntimateAnalysis(raw, paragraphs, ["Helena", "Rafael"], "intensa");
    expect(old.acts).toBeUndefined();
    expect(old.moments![0].pose).toBe("standing_embrace");
    expect(old.moments![0].act).toBeUndefined();
    // ato inventado pela IA é ignorado (vale o da posição na cena)
    const bad = normalizeIntimateAnalysis({ ...raw, moments: [{ paragraph: 12, image_prompt: "a", act: "xxx" }] }, paragraphs, ["Helena", "Rafael"], "media", ["missionario", "em_pe"]);
    expect(bad.moments![0].act).toBe("missionario");
  });

  it("modo ouvir: as íntimas preferem as poses dos atos da cena", () => {
    const moments = normalizeListenMoments(
      { moments: [{ paragraph: 12, kind: "intimate", prompt: "x", pose: "spooning" }, { paragraph: 20, kind: "intimate", prompt: "y", pose: "" }] },
      { count: 2, total: 40, existing: [], intensity: "intensa", scene: { start: 10, end: 30 }, sampleParagraphs: 4, preferredPoses: posesForActs(["de_quatro", "em_pe"]) },
    );
    const allowed = posesForActs(["de_quatro", "em_pe"]);
    for (const m of moments.filter((x) => x.kind === "intimate")) expect(allowed).toContain(m.pose);
  });
});

describe("prompts de texto com atos", () => {
  const settings = (intensity: GenerationSettings["intensity"], acts?: string[], parts = 1): GenerationSettings => ({
    targetMinutes: 10,
    parts,
    wordsPerPart: 1500 / parts,
    intensity,
    images: true,
    narration: true,
    ambient: false,
    ...(acts ? { acts } : {}),
  });
  const bible: Bible = {
    title: "T",
    subtitle: "S",
    synopsis: "x",
    tags: [],
    setting: "Nova York",
    tone: "íntimo",
    characters: [
      { name: "Helena", age: 32, description: "d", visual: "long dark hair, olive skin" },
      { name: "Rafael", age: 34, description: "d", visual: "short hair" },
    ],
    cover_brief: "c",
    cover_alt: "a",
    parts: [{ number: 1, outline: "o" }],
  };
  const acts = ["oral_ela", "de_quatro", "em_pe", "missionario"];

  it("intensa: pede vocabulário direto/baixo calão moderado, atos concretos na ordem, sequência e consentimento", () => {
    const [system, user] = partPrompt(bible, settings("intensa", acts), 1, [], "");
    expect(system.content).toContain(SAFETY_RULES);
    expect(user.content).toContain(SCENE_STYLE.intensa);
    expect(user.content).toMatch(/baixo calão MODERADO/);
    expect(user.content).toMatch(/preliminares → os atos escolhidos, um de cada vez → ritmo e mudança de posição → clímax/);
    expect(user.content).toMatch(/1\. Sexo oral nela:[\s\S]*2\. De quatro:[\s\S]*3\. Em pé:[\s\S]*4\. Missionário:/);
    expect(user.content).toMatch(/NESTA ORDEM/);
    expect(user.content).toMatch(/Consentimento claro e entusiasmado/);
    expect(user.content).toMatch(/"com força" só quando a outra pessoa quer e pediu, entre adultos/);
    // texto explícito não vaza para o image_prompt: a instrução manda manter a ilustração sugestiva
    expect(user.content).toMatch(/NÃO copie atos sexuais nem vocabulário explícito/);
  });

  it("média: explícito moderado, vocabulário polido, sem baixo calão pedido", () => {
    const user = partPrompt(bible, settings("media", acts), 1, [], "")[1].content;
    expect(user).toContain(SCENE_STYLE.media);
    expect(user).toMatch(/direto porém polido/);
    expect(user).not.toMatch(/baixo calão MODERADO/);
    expect(user).not.toMatch(/foder|fodê-la|chupá-la|buceta/);
  });

  it("leve: insinuado, sem baixo calão nem detalhe (nenhuma instrução da intensa)", () => {
    const [system, user] = partPrompt(bible, settings("leve", acts), 1, [], "");
    expect(system.content).toContain(SAFETY_RULES);
    expect(user.content).toContain(SCENE_STYLE.leve);
    expect(user.content).toMatch(/INSINUADOS/);
    expect(user.content).not.toContain(SCENE_STYLE.intensa);
    expect(user.content).not.toContain(SCENE_STYLE.media);
    expect(user.content).not.toMatch(/\b(chupá-la|fodê-la|foder|buceta|pau|bunda|peitos|gostosa|baixo calão MODERADO)\b/);
    expect(user.content).not.toMatch(/direta e coloquial/);
    expect(user.content).toMatch(/Consentimento claro e entusiasmado/);
  });

  it("as SAFETY_RULES continuam nos três prompts de texto e em todas as intensidades", () => {
    for (const i of ["leve", "media", "intensa"] as const) {
      expect(biblePrompt("t", "", settings(i, acts), [])[0].content).toContain(SAFETY_RULES);
      expect(partPrompt(bible, settings(i, acts), 1, [], "")[0].content).toContain(SAFETY_RULES);
      expect(intimateScenePrompt({ paragraphs: ["a"], characters: [{ name: "Helena", age: 32, visual: "x" }], setting: "x", intensity: i, maxEffects: 5, acts })[0].content).toContain(SAFETY_RULES);
    }
    expect(SAFETY_RULES).toMatch(/18 anos ou mais/);
    expect(SAFETY_RULES).toMatch(/consensual/);
    expect(SAFETY_RULES).toMatch(/pessoas reais/);
  });

  it("partes: cada parte recebe só os seus atos e sabe o que já aconteceu / o que virá", () => {
    const s = settings("intensa", acts, 3);
    const p2 = partActsBlock(s, 2, 3);
    const p1 = partActsBlock(s, 1, 3);
    const p3 = partActsBlock(s, 3, 3);
    expect(p1).toMatch(/Virão nas próximas partes \(não antecipe\)/);
    expect(p3).toMatch(/Já aconteceram nas partes anteriores \(não repita\)/);
    const listed = [p1, p2, p3].flatMap((b) => [...b.matchAll(/^\d+\. ([^:]+):/gm)].map((m) => m[1]));
    expect(listed).toEqual(["Sexo oral nela", "De quatro", "Em pé", "Missionário"]);
  });

  it("sem atos (jobs antigos): só o estilo da intensidade, sem lista de atos", () => {
    const user = partPrompt(bible, settings("intensa"), 1, [], "")[1].content;
    expect(user).toContain(SCENE_STYLE.intensa);
    expect(user).not.toMatch(/NESTA ORDEM/);
  });

  it("bíblia: lista os atos em ordem, pede `visual` sem roupa e outline neutro", () => {
    const user = biblePrompt("t", "", settings("intensa", acts), [])[1].content;
    expect(user).toMatch(/1\. Sexo oral nela\n2\. De quatro\n3\. Em pé\n4\. Missionário/);
    expect(user).toMatch(/NÃO inclua roupa, calçado nem acessórios/);
    expect(user).toMatch(/termos neutros e curtos/);
    expect(biblePrompt("t", "", settings("intensa"), [])[1].content).not.toMatch(/Atos e posições da cena íntima/);
  });

  it("análise da cena: a IA devolve o ato de cada imagem; o image_prompt não repete o ato nem o vocabulário", () => {
    const input = { paragraphs: ["a"], characters: [{ name: "Helena", age: 32, visual: "x" }], setting: "x", maxEffects: 5, acts };
    const user = intimateScenePrompt({ ...input, intensity: "intensa", imageCount: 2 })[1].content;
    expect(user).toMatch(/"act": o id do ato/);
    expect(user).toContain("- oral_ela: Sexo oral nela");
    expect(user).toMatch(/Poses recomendadas por ato/);
    expect(user).toMatch(/a ILUSTRAÇÃO não: o "image_prompt" NÃO descreve o ato sexual nem repete o vocabulário do texto/);
    expect(user).toMatch(/SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos/);
    expect(intimateScenePrompt({ ...input, acts: undefined, intensity: "media", imageCount: 1 })[1].content).toMatch(/"act": sempre ""/);
    expect(intimateSceneSchema.schema.properties.moments.items.properties.act).toEqual({ type: "string" });
  });

  it("modo ouvir: lista os atos e pede a pose do ato; nada disso entra na leve", () => {
    const input = { paragraphs: ["a"], characters: [{ name: "Helena", age: 32, visual: "x" }], setting: "x", intensity: "intensa" as const, targets: [3], scene: { start: 1, end: 9 }, existing: [], sampleParagraphs: 1, acts };
    const user = listenMomentsPrompt(input)[1].content;
    expect(user).toMatch(/percorre estes atos, em ordem: oral_ela \(kisses_down_the_body, leaning_over\)/);
    expect(listenMomentsPrompt({ ...input, intensity: "leve" })[1].content).not.toMatch(/percorre estes atos/);
  });
});
