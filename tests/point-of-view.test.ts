import { describe, expect, it } from "vitest";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import {
  biblePrompt,
  bibleSchema,
  intimateScenePrompt,
  isFirstPerson,
  listenMomentsPrompt,
  partPrompt,
  povBlock,
  speakerPrompt,
  translateFieldsPrompt,
  translateParagraphsPrompt,
  SAFETY_RULES,
  type Bible,
  type GenerationSettings,
} from "@/lib/ai/prompts";
import { languageProfile } from "@/lib/ai/languages";
import { resolveNarrator, resolveSignature, signatureText } from "@/lib/ai/pov";
import { segmentForNarration } from "@/lib/story-text";
import { buildNarrationPlan } from "@/lib/ai/narration";
import { namesInPassage, resolvePresent, buildSceneLook } from "@/lib/ai/scene-look";
import { normalizeIntimateAnalysis } from "@/lib/ai/intimate";
import { assignCastVoices } from "@/lib/ai/voices";

const base: GenerationSettings = { targetMinutes: 10, parts: 3, wordsPerPart: 800, intensity: "media", images: false, narration: false, ambient: false, textModel: "m" };
const first: GenerationSettings = { ...base, pointOfView: "first" };
const anon: GenerationSettings = { ...base, pointOfView: "first", format: "anonymous" };
const bible: Bible = {
  title: "T",
  subtitle: "S",
  synopsis: "Sin",
  tags: [],
  setting: "Nova York, apartamento",
  tone: "íntimo",
  narrator: "Ana",
  characters: [
    { name: "Ana", age: 30, description: "d", visual: "v" },
    { name: "Beto", age: 32, description: "d", visual: "v" },
  ],
  cover_brief: "c",
  cover_alt: "a",
  parts: [1, 2, 3].map((number) => ({ number, outline: `o${number}` })),
};
const text = (m: { content: string }[]) => m.map((x) => x.content).join("\n");

describe("povBlock e prompts", () => {
  it("3ª pessoa/história: bloco vazio e prompts sem rastro de ponto de vista", () => {
    expect(povBlock(base, null)).toBe("");
    expect(povBlock({ ...base, pointOfView: "third", format: "story" }, "Ana")).toBe("");
    expect(text(biblePrompt("Tema qualquer longo", "", base, ["media"]))).not.toMatch(/PRIMEIRA PESSOA|CONTO ANÔNIMO/);
    expect(text(partPrompt({ ...bible, narrator: "" }, base, 1, [], ""))).not.toMatch(/PRIMEIRA PESSOA|CONTO ANÔNIMO/);
  });

  it("1ª pessoa: a bíblia e TODAS as partes levam o bloco, com a narradora, e as SAFETY_RULES continuam", () => {
    const b = text(biblePrompt("Tema qualquer longo", "", first, ["media"]));
    expect(b).toContain("PRIMEIRA PESSOA");
    expect(b).toContain(SAFETY_RULES);
    for (let n = 1; n <= 3; n++) {
      const p = text(partPrompt(bible, first, n, n > 1 ? ["x"] : [], ""));
      expect(p, `parte ${n}`).toContain("PRIMEIRA PESSOA");
      expect(p).toContain("é Ana");
      expect(p).toContain(SAFETY_RULES);
    }
  });

  it("1ª pessoa com narradora única: falas narradas na 1ª, sem exemplo de diálogo com travessão", () => {
    const b = povBlock(first, "Ana");
    expect(b).toContain("Cheguei e disse oi pra ele");
    expect(b).not.toContain("— Vem — eu disse");
    expect(text(partPrompt(bible, first, 1, [], ""))).toMatch(/NÃO escreva linhas de diálogo/);
  });

  it("bíblia sem narradora escolhida pede 'narrator'; escolhida, fixa o nome", () => {
    expect(text(biblePrompt("Tema qualquer longo", "", first, ["media"]))).toContain('"narrator"');
    const cast = [{ id: "n1", slug: "ana", name: "Ana", age: 30, origin: null, personality: "", visual: "", coupleName: null, stories: [] }];
    expect(text(biblePrompt("Tema qualquer longo", "", { ...first, narratorId: "n1" }, ["media"], cast))).toContain('exatamente "Ana"');
  });

  it("voz de gente comum: forte no anônimo, leve na 1ª pessoa, ausente na 3ª, em todos os idiomas", () => {
    const a = povBlock(anon, "Ana");
    expect(a).toMatch(/PESSOA COMUM/);
    expect(a).toMatch(/aí/);
    expect(a).toMatch(/meu coração disparou/);
    expect(a).toMatch(/sem moral da história/);
    const f = povBlock(first, "Ana");
    expect(f).toMatch(/Voz: na 1ª pessoa/);
    expect(f).not.toMatch(/PESSOA COMUM/);
    expect(f).toMatch(/PROIBIDO/);
    expect(povBlock(base, "Ana")).toBe("");
    for (const [language, marker] of [["en", "my heart raced"], ["es", "mi corazón se aceleró"], ["fr", "mon cœur s'est emballé"]] as const) {
      expect(povBlock({ ...anon, language, languageName: language }, "Ana")).toContain(marker);
    }
    expect(text(partPrompt(bible, anon, 2, ["x"], ""))).toMatch(/PESSOA COMUM/);
    expect(text(partPrompt(bible, anon, 2, ["x"], ""))).toContain(SAFETY_RULES);
  });

  it("conto anônimo: confessional, ficção rotulada, assinatura fora do texto, abertura e fecho nas partes certas", () => {
    const b = text(biblePrompt("Tema qualquer longo", "", anon, ["media"]));
    expect(b).toMatch(/CONTO ANÔNIMO ENVIADO/);
    expect(b).toMatch(/nunca afirme nem sugira que o relato é verídico/);
    expect(b).toContain("Nunca contei isso a ninguém"); // exemplo de chamada em 1ª pessoa
    expect(b).not.toContain("Um encontro improvável");
    const p1 = text(partPrompt(bible, anon, 1, [], ""));
    expect(p1).toContain("abertura confessional");
    expect(p1).not.toContain("fecho pessoal de quem conta (o que ficou");
    const p3 = text(partPrompt(bible, anon, 3, ["a", "b"], "fim"));
    expect(p3).toContain("fecho pessoal");
    expect(p3).toContain("A assinatura (nome e cidade) NÃO entra no texto");
    expect(p3).toContain(SAFETY_RULES);
  });

  it("o schema da bíblia exige narrator e signature", () => {
    expect(bibleSchema.schema.required).toEqual(expect.arrayContaining(["narrator", "signature"]));
    expect(bibleSchema.schema.properties.signature.required).toEqual(["name", "city"]);
  });

  it("análises e tradução recebem o 'eu' do texto; sem narradora, nada muda", () => {
    const common = { paragraphs: ["a"], characters: [{ name: "Ana", age: 30, visual: "v" }], setting: "s", intensity: "media" as const };
    expect(text(intimateScenePrompt({ ...common, maxEffects: 3, narrator: "Ana" }))).toContain('o "eu"');
    expect(text(intimateScenePrompt({ ...common, maxEffects: 3 }))).not.toContain('o "eu"');
    expect(text(listenMomentsPrompt({ ...common, targets: [0], scene: null, existing: [], sampleParagraphs: 0, narrator: "Ana" }))).toContain("é Ana");
    expect(text(speakerPrompt([{ id: 1, before: "", line: "x", after: "" }], ["Ana", "Beto"], "Ana"))).toContain("é Ana");
    expect(text(speakerPrompt([{ id: 1, before: "", line: "x", after: "" }], ["Ana", "Beto"]))).not.toContain('o "eu"');
    const from = languageProfile("pt-BR");
    const to = languageProfile("en");
    const tr = { paragraphs: ["a"], from, to, intensity: "media" as const, names: ["Ana"], chunk: [1, 1] as [number, number] };
    expect(text(translateParagraphsPrompt({ ...tr, firstPerson: true }))).toContain("mantenha a 1ª pessoa");
    expect(text(translateParagraphsPrompt(tr))).not.toContain("mantenha a 1ª pessoa");
    expect(text(translateFieldsPrompt({ fields: { title: "x" }, from, to, context: "c", firstPerson: true }))).toContain("signature_name");
    expect(translateParagraphsPrompt({ ...tr, firstPerson: false })).toEqual(translateParagraphsPrompt(tr));
    const fields = { fields: { title: "x" }, from, to, context: "c" };
    expect(translateFieldsPrompt({ ...fields, firstPerson: false })).toEqual(translateFieldsPrompt(fields));
  });
});

describe("schema do formulário", () => {
  const form = { theme: "Um reencontro em Paraty, dez anos depois.", minutes: "10", intensity: "media" };
  const id = "11111111-1111-4111-8111-111111111111";
  it("padrão: 3ª pessoa e história", () => {
    const r = startGenerationSchema.parse(form);
    expect(r.point_of_view).toBe("third");
    expect(r.format).toBe("story");
  });
  it("anônimo força a 1ª pessoa", () => {
    expect(startGenerationSchema.parse({ ...form, format: "anonymous" }).point_of_view).toBe("first");
    expect(startGenerationSchema.parse({ ...form, format: "anonymous", point_of_view: "third" }).point_of_view).toBe("first");
  });
  it("narrator_id só em 1ª pessoa e dentro do elenco", () => {
    expect(startGenerationSchema.parse({ ...form, point_of_view: "first", narrator_id: id, castIds: [id] }).narrator_id).toBe(id);
    expect(startGenerationSchema.safeParse({ ...form, point_of_view: "third", narrator_id: id, castIds: [id] }).success).toBe(false);
    const out = startGenerationSchema.safeParse({ ...form, point_of_view: "first", narrator_id: id, castIds: [] });
    expect(out.success).toBe(false);
    expect(startGenerationSchema.parse({ ...form, point_of_view: "first", narrator_id: "" }).narrator_id).toBeUndefined();
    expect(startGenerationSchema.safeParse({ ...form, format: "outro" }).success).toBe(false);
  });
  it("isFirstPerson", () => {
    expect(isFirstPerson(base)).toBe(false);
    expect(isFirstPerson(first)).toBe(true);
    expect(isFirstPerson({ format: "anonymous" })).toBe(true);
  });
});

describe("narração em 1ª pessoa", () => {
  const cast = [
    { name: "Ana", gender: "f" as const },
    { name: "Beto", gender: "m" as const },
  ];
  it("'— Vem — eu disse' vai para a narradora; sem a opção nada muda", () => {
    const segs = segmentForNarration("— Vem — eu disse, baixinho.", cast, "pt-BR", { narratorName: "Ana" });
    expect(segs.filter((s) => s.kind === "speech").map((s) => [s.speaker, s.text])).toEqual([["Ana", "Vem"]]);
    expect(segs.some((s) => s.kind === "narration" && s.text.startsWith("eu disse"))).toBe(true);
    const sem = segmentForNarration("— Vem — eu disse, baixinho.", cast);
    expect(sem[0].speaker).not.toBe("Ana");
  });
  it("verbo na 1ª pessoa sem o pronome, e a fala do outro continua com ele", () => {
    const segs = segmentForNarration("— Fica — sussurrei.\n\n— Fico — disse Beto.", cast, "pt-BR", { narratorName: "Ana" });
    expect(segs.filter((s) => s.kind === "speech").map((s) => s.speaker)).toEqual(["Ana", "Beto"]);
    const en = segmentForNarration('"Come here," I said.', cast, "en", { narratorName: "Ana" });
    expect(en.find((s) => s.kind === "speech")?.speaker).toBe("Ana");
  });
  it("narradora com a voz do narrador mantém <soft> e [moan] (fala = falante conhecido)", () => {
    const segs = segmentForNarration("— Vem — eu disse.", cast, "pt-BR", { narratorName: "Ana" });
    const withMoan = segs.map((s) => (s.kind === "speech" ? { ...s, effect: "moan_soft" as const } : s));
    const plan = buildNarrationPlan(withMoan, {
      maxChars: 4000,
      narratorVoice: "ara",
      voices: new Map([["Ana", "ara"], ["Beto", "rex"]]),
      pauses: "xai",
      characterStyle: "soft",
      intensity: "media",
    });
    expect(plan.map((p) => p.text).join(" ")).toContain("<soft>");
    expect(plan.map((p) => p.text).join(" ")).toContain("[moan]");
  });
  it("assignCastVoices: a voz do narrador é a da narradora (sem reservar outra)", () => {
    const people = [
      { id: "a", name: "Ana", age: 30, voice: "ara", gender: "f" as const },
      { id: "b", name: "Beto", age: 32, voice: null, gender: "m" as const },
    ];
    const r = assignCastVoices(people, "sal", "tts-xai-v1", { narratorId: "a" });
    expect(r.narrator).toBe("ara");
    expect(r.voices.get("a")).toBe("ara");
    expect(r.voices.get("b")).not.toBe("ara");
  });
});

describe("imagens em 1ª pessoa", () => {
  const cast = [{ name: "Ana Souza" }, { name: "Beto" }, { name: "Cida" }];
  it("a narradora conta como presente mesmo sem o nome no trecho", () => {
    expect(namesInPassage("Beto me puxou pela cintura.", cast)).toEqual(["Beto"]);
    expect(namesInPassage("Beto me puxou pela cintura.", cast, "Ana Souza")).toEqual(["Ana Souza", "Beto"]);
    expect(resolvePresent(["Beto"], cast, "", "Ana Souza")).toEqual(["Ana Souza", "Beto"]);
    expect(resolvePresent([], cast, "Eu olhei para o mar.", "Ana Souza")).toEqual(["Ana Souza"]);
    expect(resolvePresent(["Beto"], cast)).toEqual(["Beto"]);
    expect(buildSceneLook({ characters: ["Beto"] }, cast, "", "Ana Souza").present).toEqual(["Ana Souza", "Beto"]);
  });
  it("cena íntima: a narradora entra quando a IA lista menos de duas pessoas", () => {
    const paragraphs = ["a", "b", "c", "d", "e"];
    const raw = { has_scene: true, start_paragraph: 1, end_paragraph: 3, participants: ["Beto"], moments: [], effects: [] };
    expect(normalizeIntimateAnalysis(raw, paragraphs, ["Ana", "Beto"], "media", [], "Ana").participants).toEqual(["Ana", "Beto"]);
    expect(normalizeIntimateAnalysis(raw, paragraphs, ["Ana", "Beto"], "media").participants).toEqual(["Beto"]);
    const voyeur = { ...raw, participants: ["Beto", "Cida"] };
    expect(normalizeIntimateAnalysis(voyeur, paragraphs, ["Ana", "Beto", "Cida"], "media", [], "Ana").participants).toEqual(["Beto", "Cida"]);
  });
});

describe("bíblia: narradora e assinatura", () => {
  const chars = [{ name: "Ana Souza" }, { name: "Beto" }];
  it("resolveNarrator: nome exato, primeiro nome único ou a escolhida", () => {
    expect(resolveNarrator(chars, "ana souza")).toBe("Ana Souza");
    expect(resolveNarrator(chars, "Ana")).toBe("Ana Souza");
    expect(resolveNarrator(chars, "qualquer", "Beto")).toBe("Beto");
    expect(() => resolveNarrator(chars, "Fulana")).toThrow(/não indicou quem narra/);
    expect(() => resolveNarrator(chars, "Beto", "Cida")).toThrow(/Cida/);
  });
  it("resolveSignature: limpa, limita e usa a cidade do cenário na falta dela", () => {
    expect(resolveSignature({ name: ' "Sidney" ', city: "Nova York" }, "Paris")).toEqual({ name: "Sidney", city: "Nova York" });
    expect(resolveSignature({ name: "Marina", city: "" }, "São Paulo, SP, apartamento")).toEqual({ name: "Marina", city: "São Paulo" });
    expect(resolveSignature({ name: "x".repeat(100), city: "y" }, "").name).toHaveLength(60);
    expect(() => resolveSignature({ name: "", city: "Paris" }, "Paris")).toThrow(/assinatura/);
    expect(signatureText({ name: "Sidney", city: "Nova York" })).toBe("Sidney - Nova York");
  });
});
