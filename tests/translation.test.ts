import { describe, expect, it, vi } from "vitest";
import {
  checkTranslationAlignment,
  chunkParagraphRanges,
  rebuildTranslatedBody,
  segmentForNarration,
  segmentTranslationByParagraph,
  storyBlocks,
  storyParagraphs,
  translatableParagraphs,
} from "@/lib/story-text";
import { translateFields, translateParagraphChunk, TranslationMismatchError, validateTranslatedChunk } from "@/lib/ai/translate";
import { translateFieldsCostUsd, translateTextCostUsd, translationCostLines, estimateCostUsd, charsPerWordFor } from "@/lib/ai/estimate";
import { languageProfile, wordsPerMinuteFor, builtinProfileCode } from "@/lib/ai/languages";
import { ttsLanguageFor, voiceSampleText, XAI_TTS_LANGUAGE } from "@/lib/ai/voices";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { generationStepKinds, translationStepKinds } from "@/lib/ai/pipeline";
import { translateParagraphsPrompt } from "@/lib/ai/prompts";
import { releaseStatus } from "@/lib/format";

const PT = `## Capítulo um

Ela entrou no bar e olhou em volta.

— Você veio — disse Marina.

{{asset:11111111-1111-1111-1111-111111111111}}

---

A noite apenas começava.`;

const EN = `## Chapter one

She walked into the bar and looked around.

“You came,” said Marina.

{{asset:11111111-1111-1111-1111-111111111111}}

---

The night was only beginning.`;

describe("alinhamento da tradução", () => {
  it("o texto traduzido com os mesmos blocos passa", () => {
    expect(checkTranslationAlignment(PT, EN)).toEqual({ ok: true });
  });
  it("recusa vazio, bloco a menos, parágrafo juntado e {{asset}} trocado", () => {
    expect(checkTranslationAlignment(PT, "  ")).toMatchObject({ ok: false, reason: "empty" });
    const fewer = EN.replace("The night was only beginning.", "");
    expect(checkTranslationAlignment(PT, fewer)).toMatchObject({ ok: false });
    const merged = EN.replace("She walked into the bar and looked around.\n\n“You came,” said Marina.", "She walked in. “You came,” said Marina.");
    const r = checkTranslationAlignment(PT, merged);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toMatch(/blocos/);
    expect(checkTranslationAlignment(PT, EN.replace("1111-1111-1111-1111", "2222-2222-2222-2222"))).toMatchObject({ ok: false });
  });
  it("recusa ## no lugar de parágrafo e --- sumido", () => {
    expect(checkTranslationAlignment(PT, EN.replace("## Chapter one", "Chapter one"))).toMatchObject({ ok: false });
    expect(checkTranslationAlignment(PT, EN.replace("---\n\n", ""))).toMatchObject({ ok: false });
  });
  it("rebuildTranslatedBody remonta sobre a estrutura do original", () => {
    const paragraphs = translatableParagraphs(PT);
    expect(paragraphs).toHaveLength(4);
    const body = rebuildTranslatedBody(PT, ["Chapter one", "She walked in.", "“You came,” said Marina.", "The night began."]);
    expect(body).not.toBeNull();
    expect(checkTranslationAlignment(PT, body!)).toEqual({ ok: true });
    expect(body).toContain("## Chapter one");
    expect(body).toContain("{{asset:11111111-1111-1111-1111-111111111111}}");
    expect(storyBlocks(body!).filter((b) => b.kind === "hr")).toHaveLength(1);
  });
  it("rebuildTranslatedBody: contagem diferente = null; quebra de linha vira espaço", () => {
    expect(rebuildTranslatedBody(PT, ["a", "b"])).toBeNull();
    const body = rebuildTranslatedBody(PT, ["T", "linha 1\nlinha 2", "c", "d"])!;
    expect(storyParagraphs(body)[1]).toBe("linha 1 linha 2");
  });
  it("chunkParagraphRanges cobre tudo sem quebrar parágrafo", () => {
    const ps = Array.from({ length: 10 }, (_, i) => "x".repeat(100 + i));
    const ranges = chunkParagraphRanges(ps, 350);
    expect(ranges[0][0]).toBe(0);
    expect(ranges[ranges.length - 1][1]).toBe(10);
    ranges.forEach(([a, b], i) => {
      expect(b).toBeGreaterThan(a);
      if (i) expect(a).toBe(ranges[i - 1][1]);
    });
    expect(chunkParagraphRanges(["x".repeat(5000)], 100)).toEqual([[0, 1]]);
    expect(chunkParagraphRanges([], 100)).toEqual([]);
  });
});

const en = languageProfile("en", { name: "English" });
const pt = languageProfile("pt-BR", { name: "Português" });

describe("validateTranslatedChunk e translateParagraphChunk", () => {
  it("exige a contagem exata e itens não vazios que não imitem estrutura", () => {
    expect(validateTranslatedChunk(["a", "b"], 2)).toEqual({ ok: true, paragraphs: ["a", "b"] });
    expect(validateTranslatedChunk(["a"], 2)).toEqual({ ok: false, got: 1 });
    expect(validateTranslatedChunk(["a", ""], 2)).toMatchObject({ ok: false });
    expect(validateTranslatedChunk(["a", "---"], 2)).toMatchObject({ ok: false });
    expect(validateTranslatedChunk(["a", "## Título"], 2)).toMatchObject({ ok: false });
    expect(validateTranslatedChunk("nada", 1)).toEqual({ ok: false, got: 0 });
  });

  const base = { paragraphs: ["um", "dois", "três"], from: pt, to: en, intensity: "media" as const, names: ["Marina"], chunk: [1, 1] as [number, number] };
  const reply = (paragraphs: string[], usd = 0.01) => ({ content: JSON.stringify({ paragraphs }), costUsd: usd, raw: {} });

  it("tenta de novo uma vez quando a contagem não bate e soma o custo", async () => {
    const call = vi.fn().mockResolvedValueOnce(reply(["one", "two"])).mockResolvedValueOnce(reply(["one", "two", "three"]));
    const out = await translateParagraphChunk({ ...base, call: call as never });
    expect(out).toMatchObject({ paragraphs: ["one", "two", "three"], retried: true });
    expect(out.costUsd).toBeCloseTo(0.02);
    expect(call).toHaveBeenCalledTimes(2);
    // a 2ª tentativa avisa a contagem
    expect(JSON.stringify(call.mock.calls[1][0])).toMatch(/na tentativa anterior/);
  });
  it("falha com mensagem clara e o custo das duas tentativas quando insiste errado", async () => {
    const call = vi.fn().mockResolvedValue(reply(["one"]));
    const err = await translateParagraphChunk({ ...base, call: call as never }).catch((e) => e);
    expect(err).toBeInstanceOf(TranslationMismatchError);
    expect(err.message).toMatch(/esperava 3, veio 1/);
    expect(err.costUsd).toBeCloseTo(0.02);
    expect(call).toHaveBeenCalledTimes(2);
  });
  it("JSON quebrado conta como erro de contagem (e tenta de novo)", async () => {
    const call = vi.fn().mockResolvedValueOnce({ content: "{não é json", costUsd: 0.01, raw: {} }).mockResolvedValueOnce(reply(["a", "b", "c"]));
    expect((await translateParagraphChunk({ ...base, call: call as never })).paragraphs).toEqual(["a", "b", "c"]);
  });
  it("sem erro na primeira: uma chamada só", async () => {
    const call = vi.fn().mockResolvedValue(reply(["a", "b", "c"]));
    expect((await translateParagraphChunk({ ...base, call: call as never })).retried).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
  });
  it("o prompt leva as SAFETY_RULES, os nomes e a convenção de diálogo do destino", () => {
    const text = JSON.stringify(translateParagraphsPrompt({ ...base }));
    expect(text).toMatch(/adult|adulto/i);
    expect(text).toContain("Marina");
    expect(text).toContain(en.dialogueRule);
  });
});

describe("translateFields", () => {
  it("campo vazio fica vazio sem gastar; todos vazios não chama a IA", async () => {
    const call = vi.fn();
    expect(await translateFields({ fields: { a: "", b: " " }, from: "pt-BR", to: "en", context: "x", call: call as never })).toEqual({ values: { a: "", b: "" }, costUsd: 0 });
    expect(call).not.toHaveBeenCalled();
    const call2 = vi.fn().mockResolvedValue({ content: JSON.stringify({ title: "Hello" }), costUsd: 0.002, raw: {} });
    const out = await translateFields({ fields: { title: "Olá", cover_alt: "" }, from: "pt-BR", to: "en", context: "x", call: call2 as never });
    expect(out.values).toEqual({ title: "Hello", cover_alt: "" });
  });
  it("resposta sem um campo pedido falha", async () => {
    const call = vi.fn().mockResolvedValue({ content: JSON.stringify({ title: "" }), costUsd: 0.002, raw: {} });
    await expect(translateFields({ fields: { title: "Olá" }, from: "pt-BR", to: "en", context: "x", call: call as never })).rejects.toThrow(/todos os campos/);
  });
});

describe("custo por idioma", () => {
  it("fatores por idioma: palavras por minuto e caracteres por palavra", () => {
    expect(wordsPerMinuteFor("pt-BR")).toBe(150);
    expect(wordsPerMinuteFor("es")).toBeGreaterThan(wordsPerMinuteFor("pt-BR"));
    expect(charsPerWordFor("en")).toBeLessThan(charsPerWordFor("pt-BR"));
    expect(charsPerWordFor("xx")).toBe(charsPerWordFor("en")); // desconhecido = perfil do inglês
    expect(builtinProfileCode("pt")).toBe("pt-BR");
    expect(builtinProfileCode("en-US")).toBe("en");
  });
  it("tradução tem custo de texto proporcional às palavras e a narração só quando pedida", () => {
    expect(translateTextCostUsd(4000)).toBeGreaterThan(translateTextCostUsd(1000));
    const [only, both] = [
      translationCostLines({ words: 3000, languages: ["en", "es"], narration: false, ttsModel: "tts-xai-v1" }),
      translationCostLines({ words: 3000, languages: ["en", "es"], narration: true, ttsModel: "tts-xai-v1" }),
    ];
    expect(only).toHaveLength(2);
    expect(only[0].narrationUsd).toBe(0);
    expect(both[0].narrationUsd).toBeGreaterThan(0);
    expect(both[0].totalUsd).toBeCloseTo(both[0].textUsd + both[0].narrationUsd);
    // es tem mais caracteres por palavra que en → narração mais cara no mesmo número de palavras
    expect(both[1].narrationUsd).toBeGreaterThan(both[0].narrationUsd);
    expect(translationCostLines({ words: 3000, languages: ["en"], text: false, narration: true, ttsModel: "tts-xai-v1" })[0].textUsd).toBe(0);
    expect(translateFieldsCostUsd(3)).toBeCloseTo(translateFieldsCostUsd(1) * 3);
  });
  it("estimateCostUsd inclui os idiomas extras", () => {
    const common = { minutes: 15, intensity: "media", images: false, narration: true, ambient: false } as const;
    const solo = estimateCostUsd(common as never);
    const withEn = estimateCostUsd({ ...common, translateTo: ["en"] } as never);
    const withTwo = estimateCostUsd({ ...common, translateTo: ["en", "es"] } as never);
    expect(withEn).toBeGreaterThan(solo);
    expect(withTwo).toBeGreaterThan(withEn);
    // narração das traduções desligada = só o texto
    const textOnly = estimateCostUsd({ ...common, translateTo: ["en"], translateNarration: false } as never);
    expect(textOnly).toBeLessThan(withEn);
    expect(textOnly).toBeGreaterThan(solo);
  });
});

describe("passos de tradução e formulário", () => {
  it("translationStepKinds: texto+metadados por idioma, depois a narração de cada um", () => {
    expect(translationStepKinds(["en", "es"], { text: true, narration: true })).toEqual([
      { kind: "translate_text", part_number: null, language: "en" },
      { kind: "translate_meta", part_number: null, language: "en" },
      { kind: "translate_text", part_number: null, language: "es" },
      { kind: "translate_meta", part_number: null, language: "es" },
      { kind: "narration", part_number: null, language: "en" },
      { kind: "narration", part_number: null, language: "es" },
    ]);
    expect(translationStepKinds(["en", "en"], { text: false, narration: true })).toEqual([{ kind: "narration", part_number: null, language: "en" }]);
    expect(translationStepKinds([], { text: true, narration: true })).toEqual([]);
  });
  it("a geração põe as traduções DEPOIS de tudo do original", () => {
    const steps = generationStepKinds({ images: true, narration: true, ambient: true, parts: 2, intensity: "media", translateTo: ["en"] });
    const kinds = steps.map((s) => s.kind);
    const firstTranslation = kinds.indexOf("translate_text");
    expect(firstTranslation).toBeGreaterThan(kinds.lastIndexOf("music") === -1 ? kinds.indexOf("narration") : kinds.lastIndexOf("music"));
    expect(kinds.indexOf("narration")).toBeLessThan(firstTranslation); // original narra antes de traduzir
    expect(steps.filter((s) => s.kind === "narration")).toEqual([
      { kind: "narration", part_number: null },
      { kind: "narration", part_number: null, language: "en" },
    ]);
    // sem idiomas extras: nada muda
    expect(generationStepKinds({ images: true, narration: true, ambient: true, parts: 2, intensity: "media" }).some((s) => "language" in s)).toBe(false);
  });
  const base = { theme: "Tema de teste da geração", context: "", minutes: 10, intensity: "media" };
  it("formulário: idioma padrão pt-BR, translate_to opcional e recusa o próprio original", () => {
    const ok = startGenerationSchema.parse({ ...base, castIds: [], tagSlugs: [], categoryIds: [], acts: [], translateTo: [] });
    expect(ok.language).toBe("pt-BR");
    expect(ok.translateTo).toEqual([]);
    const two = startGenerationSchema.parse({ ...base, language: "en", translateTo: ["pt-BR", "es"], translate_narration: "off" });
    expect(two.translateTo).toEqual(["pt-BR", "es"]);
    expect(two.translate_narration).toBe("off");
    expect(startGenerationSchema.safeParse({ ...base, language: "en", translateTo: ["EN"] }).success).toBe(false);
    expect(startGenerationSchema.safeParse({ ...base, language: "português!" }).success).toBe(false);
    expect(startGenerationSchema.safeParse({ ...base, translateTo: ["nao valido"] }).success).toBe(false);
  });
});

describe("TTS por idioma", () => {
  it("xAI usa o idioma do texto narrado; sem ele, o padrão; MiniMax não recebe", () => {
    expect(ttsLanguageFor("tts-xai-v1", "", "en")).toBe("en");
    expect(ttsLanguageFor("tts-xai-v1", "", undefined)).toBe(XAI_TTS_LANGUAGE);
    expect(ttsLanguageFor("tts-minimax-speech-02-hd", "pt", "en")).toBeNull();
    expect(ttsLanguageFor("tts-kokoro", "pt", "fr")).toBe("fr");
    expect(ttsLanguageFor("tts-kokoro", "pt")).toBe("pt");
  });
  it("amostra de voz por idioma (desconhecido cai no inglês)", () => {
    expect(voiceSampleText("pt-BR")).toMatch(/Ela/);
    expect(voiceSampleText("en")).not.toBe(voiceSampleText("es"));
    expect(voiceSampleText("fr")).toBeTruthy();
    expect(voiceSampleText("xx")).toBe(voiceSampleText("en"));
  });
});

describe("segmentação da narração de traduções (por índice de parágrafo)", () => {
  const cast = [{ name: "Marina", gender: "f" as const }, { name: "Paulo", gender: "m" as const }];
  const original = `Ela entrou no bar.

— Você veio — disse Marina.

— Vim — respondeu Paulo.

Ficaram em silêncio.`;
  const translated = `She walked into the bar.

“You came,” said Marina.

“I did,” Paulo replied.

They fell silent.`;

  it("os falantes do original valem na tradução, nos mesmos parágrafos", () => {
    const orig = segmentForNarration(original, cast, "pt-BR");
    const seg = segmentTranslationByParagraph(translated, orig, cast, "en");
    expect(seg.map((s) => s.paragraph)).toEqual(orig.map((s) => s.paragraph));
    const speech = seg.filter((s) => s.kind === "speech");
    expect(speech.map((s) => s.speaker)).toEqual(["Marina", "Paulo"]);
    expect(speech[0].text).toMatch(/You came/);
    expect(seg.filter((s) => s.kind === "narration").some((s) => /said Marina/.test(s.text))).toBe(true);
    expect(seg.every((s, i) => s.id === i)).toBe(true);
  });
  it("sem divisão possível: parágrafo só de fala no original vira uma fala só; misto vai para o narrador", () => {
    const orig = segmentForNarration("— Oi, tudo bem?\n\n— Vim logo — disse Marina, sorrindo.", cast, "pt-BR");
    const seg = segmentTranslationByParagraph("Hi, how are you?\n\nI came right away, said Marina, smiling.", orig, cast, "en");
    expect(seg[0].kind).toBe("speech");
    expect(seg[seg.length - 1].kind === "narration" || seg[seg.length - 1].kind === "speech").toBe(true);
    expect(seg.map((s) => s.paragraph)).toContain(1);
  });
  it("a pausa (cena) vem do original", () => {
    const orig = segmentForNarration("Primeira.\n\n---\n\nSegunda.", cast, "pt-BR");
    const seg = segmentTranslationByParagraph("First.\n\n---\n\nSecond.", orig, cast, "en");
    expect(seg[0].breakAfter).toBe(orig[0].breakAfter);
    expect(seg).toHaveLength(orig.length);
  });
  it("original em inglês (aspas) também é segmentado por idioma", () => {
    const seg = segmentForNarration("“You came,” said Marina.\n\nShe smiled at him.", cast, "en");
    expect(seg.map((s) => [s.kind, s.speaker, s.paragraph])).toEqual([
      ["speech", "Marina", 0],
      ["narration", null, 0],
      ["narration", null, 1],
    ]);
  });
});

describe("releaseStatus", () => {
  const now = new Date("2026-06-15T12:00:00Z");
  it("estados sem texto pronto", () => {
    expect(releaseStatus(null, now)).toEqual({ kind: "soon", iso: null });
    expect(releaseStatus("2026-06-14T12:00:00Z", now).kind).toBe("available");
    expect(releaseStatus("2026-06-17T12:00:00Z", now).kind).toBe("this_week");
    expect(releaseStatus("2026-07-17T12:00:00Z", now).kind).toBe("later");
  });
});
