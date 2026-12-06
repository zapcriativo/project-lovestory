import { describe, expect, it } from "vitest";
import { buildSceneLook, cleanLookField, namesInPassage, resolvePresent } from "@/lib/ai/scene-look";
import { matchAvatarPaths } from "@/lib/ai/cast";
import { sceneImagePrompt, partPrompt, partSchema, listenMomentsPrompt, listenMomentsSchema, biblePrompt, type Bible, type GenerationSettings } from "@/lib/ai/prompts";
import { normalizeListenMoments } from "@/lib/ai/listen";
import { sanitizeIntimateScene, INTIMATE_EDIT_AVOID, INTIMATE_EDIT_RULES, buildIntimateEditPrompt, INTIMATE_GENERATION_EDIT_PROMPT_MAX } from "@/lib/venice/intimate-prompt";
import { INTIMATE_POSES } from "@/lib/ai/poses";

const cast = [
  { name: "Helena Costa", visual: "long wavy dark auburn hair, warm olive skin, green eyes" },
  { name: "Rafael", visual: "short dark hair, light stubble, athletic build" },
  { name: "Lívia", visual: "blonde hair, blue eyes" },
];

describe("aparência da passagem (roupa, lugar, quem aparece)", () => {
  it("resolvePresent: nomes da IA (completo ou primeiro), na ordem do elenco; desconhecidos saem", () => {
    expect(resolvePresent(["Rafael", "helena", "Fulana"], cast)).toEqual(["Helena Costa", "Rafael"]);
    expect(resolvePresent(["LIVIA"], cast)).toEqual(["Lívia"]);
  });

  it("primeiro nome ambíguo não casa; sem nome válido da IA, vale quem o trecho cita; sem nada, vazio (= todas)", () => {
    const twins = [{ name: "Ana Paula" }, { name: "Ana Clara" }, { name: "Rafael" }];
    expect(resolvePresent(["Ana"], twins)).toEqual([]);
    expect(resolvePresent(["Ana Clara"], twins)).toEqual(["Ana Clara"]);
    expect(resolvePresent([], cast, "Rafael abriu a porta e Lívia riu.")).toEqual(["Rafael", "Lívia"]);
    expect(resolvePresent(undefined, cast, "A rua estava vazia.")).toEqual([]);
    expect(namesInPassage("Helenas e Rafaelzinho", cast)).toEqual([]); // palavra inteira
  });

  it("cleanLookField: uma linha, sem termos proibidos nas imagens, com limite", () => {
    expect(cleanLookField("  a black   cocktail dress\n and heels.  ")).toBe("a black cocktail dress and heels");
    expect(cleanLookField("a young girl in a school uniform, tied up")).not.toMatch(/young|girl|school|uniform|tied/i);
    expect(cleanLookField(42)).toBe("");
    expect(cleanLookField("word ".repeat(200)).length).toBeLessThanOrEqual(400);
  });

  it("sceneImagePrompt: só as personagens presentes, com o visual; roupa e lugar da passagem; nunca roupa genérica", () => {
    const look = buildSceneLook(
      { characters: ["Helena"], outfit: "Helena in a fitted black cocktail dress and heels", place: "wet street outside a Manhattan nightclub at 2 a.m., neon signs" },
      cast,
    );
    const prompt = sceneImagePrompt("leaving the club, her hand in his", { characters: cast, setting: "Nova York" }, "square", look);
    expect(prompt).toContain("Helena Costa: long wavy dark auburn hair");
    expect(prompt).not.toContain("Rafael:");
    expect(prompt).not.toContain("Lívia:");
    expect(prompt).toMatch(/ONLY these people appear/);
    expect(prompt).toMatch(/Outfits in this scene \(from the story passage; they override any clothing[^)]*\): Helena in a fitted black cocktail dress and heels/);
    expect(prompt).toMatch(/Place, time and light of this exact moment \(from the story passage\): wet street outside a Manhattan nightclub at 2 a\.m\./);
    expect(prompt).toMatch(/never in generic casual clothes unless the scene says so/);
  });

  it("sem `look` (partes e momentos antigos): todas as personagens, como antes", () => {
    const prompt = sceneImagePrompt("walking by the sea", { characters: cast, setting: "Paraty" });
    for (const c of cast) expect(prompt).toContain(`${c.name}: ${c.visual}`);
    expect(prompt).not.toMatch(/Outfits in this scene/);
    expect(prompt).not.toMatch(/ONLY these people/);
    // IA indicou alguém que não existe: não esvazia o elenco
    expect(sceneImagePrompt("x", { characters: cast, setting: "" }, "wide", { present: ["Ninguém"] })).toContain("Rafael:");
  });

  it("a cena do texto passa pelo sanitizador: vocabulário explícito (en/pt) nunca chega à imagem", () => {
    const prompt = sceneImagePrompt("he fucks her from behind, ela chupa ele, blowjob, doggy style", { characters: cast, setting: "x" });
    expect(prompt).not.toMatch(/fuck|chup|blowjob|doggy/i);
  });

  it("sanitizador: vocabulário dos atos (en e pt) sai; nudez artística e poses do catálogo continuam", () => {
    const dirty = "she is fucking, he sucks, licking, orgasm, anal, cowgirl, 69, buceta, pau duro, ele a fode, gozar, chupar, sexo oral";
    const clean = sanitizeIntimateScene(dirty);
    expect(clean).not.toMatch(/fuck|suck|lick|orgasm|anal\b|cowgirl|69|buceta|\bpau\b|fode|gozar|chupar|sexo oral/i);
    expect(sanitizeIntimateScene("São Paulo, 1969, Paulo, nude couple entwined, bare shoulders, foreplay")).toBe("São Paulo, 1969, Paulo, nude couple entwined, bare shoulders, foreplay");
    for (const p of INTIMATE_POSES) expect(sanitizeIntimateScene(p.description), p.id).toBe(p.description);
  });
});

describe("campos novos do JSON da IA", () => {
  const settings: GenerationSettings = { targetMinutes: 10, parts: 1, wordsPerPart: 1500, intensity: "media", images: true, narration: true, ambient: false };
  const bible: Bible = {
    title: "T",
    subtitle: "S",
    synopsis: "x",
    tags: [],
    setting: "Nova York",
    tone: "t",
    characters: [{ name: "Helena", age: 32, description: "d", visual: "dark hair" }],
    cover_brief: "c",
    cover_alt: "a",
    parts: [{ number: 1, outline: "o" }],
  };

  it("parte: pede image_cast, image_outfit e image_place conforme a passagem, nunca roupa casual genérica", () => {
    const user = partPrompt(bible, settings, 1, [], "")[1].content;
    expect(user).toMatch(/"image_cast"/);
    expect(user).toMatch(/"image_outfit"[\s\S]*conforme o texto/);
    expect(user).toMatch(/nunca "roupa casual genérica"/);
    expect(user).toMatch(/"image_place"[\s\S]*hora do dia e a luz DESSE momento/);
    expect(user).toMatch(/quem não está na passagem não entra/);
    expect(partSchema.schema.required).toEqual(expect.arrayContaining(["image_cast", "image_outfit", "image_place"]));
    expect(biblePrompt("t", "", settings, [])[1].content).toMatch(/figurino muda a cada cena/);
  });

  it("momentos do modo ouvir: characters/outfit/place no schema e no prompt", () => {
    const item = listenMomentsSchema.schema.properties.moments.items;
    expect(item.required).toEqual(expect.arrayContaining(["characters", "outfit", "place"]));
    const user = listenMomentsPrompt({ paragraphs: ["a"], characters: [{ name: "Helena", age: 32, visual: "x" }], setting: "x", intensity: "media", targets: [0], scene: null, existing: [], sampleParagraphs: 0 })[1].content;
    expect(user).toMatch(/"characters": nomes/);
    expect(user).toMatch(/"outfit": em INGLÊS/);
    expect(user).toMatch(/"place": em INGLÊS/);
    expect(user).toMatch(/a roupa e o lugar vêm do texto de cada passagem/);
  });

  it("normalizeListenMoments carrega characters/outfit/place (limpos); íntima não leva roupa", () => {
    const moments = normalizeListenMoments(
      {
        moments: [
          { paragraph: 2, kind: "scene", prompt: "p", characters: ["Helena", 3], outfit: "a red evening dress", place: "a rooftop bar at night" },
          { paragraph: 14, kind: "intimate", prompt: "q", characters: ["Helena"], outfit: "nude", place: "a bedroom at night", pose: "" },
        ],
      },
      { count: 2, total: 20, existing: [], intensity: "intensa", scene: { start: 10, end: 18 }, sampleParagraphs: 4 },
    );
    const scene = moments.find((m) => m.kind === "scene")!;
    expect(scene).toMatchObject({ characters: ["Helena"], outfit: "a red evening dress", place: "a rooftop bar at night" });
    const intimate = moments.find((m) => m.kind === "intimate");
    if (intimate) expect(intimate.outfit).toBeUndefined();
  });
});

describe("avatar certo na imagem base (Qwen)", () => {
  const rows = [
    { name: "Helena Costa", avatar_path: "a/helena-costa.webp" },
    { name: "Helena Prado", avatar_path: "a/helena-prado.webp" },
    { name: "Rafael", avatar_path: "a/rafael.webp" },
    { name: "Sem Foto", avatar_path: null },
  ];

  it("nome completo casa; primeiro nome só se for único", () => {
    expect(matchAvatarPaths(rows, ["Helena Costa", "rafael"])).toEqual(["a/helena-costa.webp", "a/rafael.webp"]);
    expect(matchAvatarPaths(rows, ["Rafael", "Helena Prado"])).toEqual(["a/rafael.webp", "a/helena-prado.webp"]);
  });

  it("duas personagens com o mesmo primeiro nome: ambíguo = null (cai no Seedream)", () => {
    expect(matchAvatarPaths(rows, ["Helena", "Rafael"])).toBeNull();
    expect(matchAvatarPaths([{ name: "Rafael", avatar_path: "x" }, { name: "Rafael", avatar_path: "y" }], ["Rafael"])).toBeNull();
  });

  it("dois participantes com o mesmo primeiro nome e só um avatar por primeiro nome: não repete a foto", () => {
    const one = [{ name: "Ana Paula", avatar_path: "a/ap.webp" }, { name: "Rafael", avatar_path: "a/r.webp" }];
    expect(matchAvatarPaths(one, ["Ana", "Ana Clara"])).toBeNull();
    expect(matchAvatarPaths(one, ["Ana Paula", "Ana Paula"])).toBeNull();
  });

  it("sem avatar ou sem participantes: null", () => {
    expect(matchAvatarPaths(rows, ["Sem Foto"])).toBeNull();
    expect(matchAvatarPaths(rows, ["Desconhecida"])).toBeNull();
    expect(matchAvatarPaths(rows, [])).toBeNull();
  });
});

describe("prompt do Qwen Edit: regras repostas e negative no texto, dentro de 1500", () => {
  const couple = [
    { name: "Helena", age: 32, visual: "long wavy dark auburn hair, warm olive skin, soft curves, green eyes" },
    { name: "Rafael", age: 35, visual: "short dark hair, light stubble, athletic build" },
  ];
  it("traz 'no one asleep, drunk or unconscious', traços adultos e o 'Avoid:'; nunca passa do limite (2000 na geração; 1500 no qwen-edit-uncensored)", () => {
    expect(INTIMATE_EDIT_RULES).toMatch(/no one asleep, drunk or unconscious/);
    expect(INTIMATE_EDIT_RULES).toMatch(/clearly adult face and body/);
    expect(INTIMATE_EDIT_AVOID).toMatch(/^Avoid: minors/);
    const long = "very long description ".repeat(80);
    for (const pose of ["", ...INTIMATE_POSES.map((p) => p.description), long]) {
      const prompt = buildIntimateEditPrompt({ scene: long, pose, setting: long, subjects: [{ ...couple[0], visual: long }, { ...couple[1], visual: long }] });
      expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
      expect(prompt).toContain(INTIMATE_EDIT_RULES);
      expect(prompt).toContain(INTIMATE_EDIT_AVOID);
    }
    const normal = buildIntimateEditPrompt({ scene: "a slow kiss", pose: INTIMATE_POSES[0].description, setting: "Paraty", subjects: couple });
    expect(normal.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(buildIntimateEditPrompt({ scene: "a slow kiss", pose: INTIMATE_POSES[0].description, setting: "Paraty", subjects: couple }, 1500).length).toBeLessThanOrEqual(1500);
    expect(normal).toContain("Helena: a clearly adult person");
  });
});

describe("sanitizeIntimateScene: português com acento e pronome enclítico, e falsos positivos", () => {
  const gone = (text: string) => sanitizeIntimateScene(text);

  it("verbos do SCENE_STYLE com pronome (-la, -lo, -las, -los, -se) e com acento saem inteiros", () => {
    expect(gone("ele começa a fodê-la; chupá-la; gozá-lo")).toBe("ele começa a;;");
    for (const t of ["fodê-la", "chupá-la", "gozá-lo", "chupá-los", "fodê-las", "foder-se", "chupar-se", "gozar-se", "fodê-lo", "chupá-lo", "gozá-la", "FODÊ-LA", "foder", "chupar", "gozar", "fode", "chupa", "goza", "fodendo", "chupando", "gozando"]) {
      expect(gone(`they ${t} now`), t).toBe("they now");
    }
  });

  it("clitóris sai inteiro (com e sem acento)", () => {
    expect(gone("o clitóris dela")).toBe("o dela");
    expect(gone("clitoris")).toBe("");
    expect(gone("clitoral")).toBe("");
  });

  it("termos em inglês e português listados pelo QA saem", () => {
    const terms = ["ass", "tits", "boobs", "balls", "erection", "spanking", "giving head", "eating her out", "pênis", "penis", "vagina", "boquete", "rola", "pinto", "mamilos", "nipples", "ereto", "ejaculação", "ereção", "penetração", "buceta", "pau", "bunda", "peitos", "gostosa", "sexo oral"];
    for (const t of terms) expect(gone(`a ${t} b`), t).toBe("a b");
  });

  it("palavras legítimas ficam (rolar, pintor, Paulo, class, assistant, peito...)", () => {
    for (const t of ["rolar", "pintor", "Paulo", "paulista", "peito", "pintura", "rolando", "class", "glass", "assistant", "basement", "ballroom", "passion", "bare shoulders", "nude couple entwined", "foreplay", "peitoral", "Goiás", "Fortaleza", "Pauliceia"]) {
      expect(gone(`x ${t} y`), t).toBe(`x ${t} y`);
    }
  });
});

describe("prompt do Qwen Edit: sem linha vazia", () => {
  it("quando o orçamento do lugar chega a 0 a linha 'Setting:' some; nada de 'Setting: .' nem 'Moment: ' vazios", () => {
    const long = "a very long description of something ".repeat(40);
    const prompt = buildIntimateEditPrompt({
      scene: long,
      pose: long,
      setting: "a colonial inn in Paraty",
      subjects: [{ name: "Helena ".repeat(6), age: 33, visual: long }, { name: "Rafael ".repeat(6), age: 36, visual: long }],
    });
    expect(prompt.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(prompt).not.toMatch(/Setting: \.|Moment: ?\n|Setting: ?\n/);
    for (const line of prompt.split("\n")) expect(line.trim().length).toBeGreaterThan(0);
    // sem lugar na entrada: também sem a linha
    expect(buildIntimateEditPrompt({ scene: "x", subjects: [] })).not.toMatch(/Setting/);
  });
});

describe("sceneImagePrompt sanitiza visual e setting (cenas usam safe_mode:false)", () => {
  it("visual e setting passam por sanitizeIntimateField: termos proibidos saem e 'woman' vira 'adult woman'", () => {
    const prompt = sceneImagePrompt(
      "a dinner",
      { characters: [{ name: "Ana", visual: "a petite young girl, 19 years old, woman with long hair, wearing a school uniform" }], setting: "a classroom in São Paulo, fodê-la" },
      "wide",
    );
    expect(prompt).not.toMatch(/petite|young|girl|19 years old|school|uniform|classroom|fodê/i);
    expect(prompt).toContain("adult woman with long hair");
    expect(prompt).toContain("São Paulo");
    expect(sceneImagePrompt("x", { characters: [], setting: "" })).not.toMatch(/Setting of the story/);
  });
});
