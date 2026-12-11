import { describe, expect, it } from "vitest";
import { checkTextInstruction, fallbackBriefing, regenContext, resolveRegenCast, textRegenWarnings } from "@/lib/ai/regen-text";
import { regenerateTextCostLines, regenerateTextCostUsd } from "@/lib/ai/estimate";
import { biblePrompt, partPrompt, SAFETY_RULES, type Bible, type GenerationSettings } from "@/lib/ai/prompts";
import { isMainTextJob, openRegenerateTextJobId } from "@/lib/ai/pipeline";
import { buildListenReading, listenInventory } from "@/lib/ai/listen";
import { layoutListenImages } from "@/lib/ai/edit-image";
import { reconcileCast, type CastCharacter } from "@/lib/ai/cast";

const person = (id: string, name: string): CastCharacter => ({ id, slug: name.toLowerCase(), name, age: 30, origin: "Brasil", personality: `Personalidade de ${name}`, visual: `Visual de ${name}`, stories: [] });
const base: GenerationSettings = { targetMinutes: 10, parts: 1, wordsPerPart: 1500, intensity: "media", images: false, narration: false, ambient: false, regenerateText: { instruction: "" } };

describe("elenco da reescrita do texto", () => {
  it("usa SEMPRE o elenco atual da história, não o do job original, e marca a troca", () => {
    const r = resolveRegenCast(["b", "c", "b"], ["a", "b"]);
    expect(r.castIds).toEqual(["b", "c"]);
    expect(r.changed).toBe(true);
    expect(resolveRegenCast(["a", "b"], ["b", "a"]).changed).toBe(false);
    expect(resolveRegenCast(["a"], null).changed).toBe(false);
  });

  it("o prompt da bíblia traz as personagens ATUAIS (e não as antigas) e proíbe criar novas", () => {
    const oldCast = [person("a", "Helena"), person("b", "Rafael")];
    const newCast = [person("c", "Camila"), person("d", "Bruno")];
    const prompt = biblePrompt("Tema", regenContext({ context: "", title: "T", synopsis: "S", instruction: "" }), { ...base, castIds: ["c", "d"] }, ["leve"], newCast);
    const text = prompt.map((m) => m.content).join("\n");
    expect(text).toContain("Camila");
    expect(text).toContain("Bruno");
    expect(text).toContain("Visual de Camila");
    for (const gone of oldCast) expect(text).not.toContain(gone.name);
    expect(text).toContain("NÃO crie personagens novas");
    expect(text).toContain(SAFETY_RULES.slice(0, 40));
  });

  it("a reconciliação exige TODAS as personagens atuais na bíblia nova", () => {
    const cast = [person("c", "Camila"), person("d", "Bruno")];
    const bible = [{ name: "Camila", age: 30, description: "", visual: "", existing_slug: "camila" }];
    expect(() => reconcileCast(bible, cast)).toThrow(/Bruno/);
    const ok = reconcileCast([...bible, { name: "Bruno", age: 30, description: "", visual: "", existing_slug: "bruno" }], cast);
    expect(ok.assignments.every((a) => a.type === "existing")).toBe(true);
  });

  it("a parte usa a bíblia nova (nomes atuais) e leva a instrução extra", () => {
    const bible: Bible = {
      title: "T", subtitle: "", synopsis: "", tags: [], setting: "Lisboa", tone: "", cover_brief: "", cover_alt: "",
      characters: [{ name: "Camila", age: 30, description: "d", visual: "v" }, { name: "Bruno", age: 31, description: "d", visual: "v" }],
      parts: [{ number: 1, outline: "Camila encontra Bruno." }],
    };
    const text = partPrompt(bible, { ...base, regenerateText: { instruction: "mais lento" } }, 1, [], "").map((m) => m.content).join("\n");
    expect(text).toContain("Camila encontra Bruno.");
    expect(text).toContain("Instrução extra do editor");
    expect(text).toContain("mais lento");
  });
});

describe("instrução, custo e avisos", () => {
  it("instrução vazia vale; longa ou proibida é recusada", () => {
    expect(checkTextInstruction(undefined)).toEqual({ ok: true, instruction: "" });
    expect(checkTextInstruction("   ")).toEqual({ ok: true, instruction: "" });
    expect(checkTextInstruction("a".repeat(501)).ok).toBe(false);
    expect(checkTextInstruction("a personagem tem 15 anos").ok).toBe(false);
    expect(checkTextInstruction("mais tensão no começo")).toEqual({ ok: true, instruction: "mais tensão no começo" });
  });

  it("custo = bíblia + partes", () => {
    const l = regenerateTextCostLines(3);
    expect(l.totalUsd).toBeCloseTo(l.bibleUsd + l.partsUsd, 10);
    expect(regenerateTextCostUsd(3)).toBeGreaterThan(regenerateTextCostUsd(1));
  });

  it("avisos dizem o que ficou desatualizado", () => {
    const w = textRegenWarnings({ castChanged: true, hasNarration: true, hasImages: true, hasAmbientScenes: true, translationLanguages: ["en"] }).join("\n");
    expect(w).toMatch(/narração/);
    expect(w).toMatch(/imagens/);
    expect(w).toMatch(/ambiente/);
    expect(w).toMatch(/en/);
    expect(w).toMatch(/título/);
    expect(textRegenWarnings({ castChanged: false, hasNarration: false, hasImages: false, hasAmbientScenes: false, translationLanguages: [] }).join("\n")).not.toMatch(/título/);
  });
});

describe("contexto e briefing da reescrita", () => {
  it("o contexto mantém o briefing original, cita título/sinopse atuais e inclui a instrução só quando existe", () => {
    const c = regenContext({ context: "Contexto original", title: "Meu título", synopsis: "Minha sinopse", instruction: "final suave" });
    expect(c).toContain("Contexto original");
    expect(c).toContain("Meu título");
    expect(c).toContain("Minha sinopse");
    expect(c).toContain("final suave");
    expect(regenContext({ context: "", title: "T", synopsis: "", instruction: "" })).not.toContain("Instrução extra");
    expect(regenContext({ context: "", title: "T", synopsis: "", instruction: "" })).toContain("(sem sinopse)");
  });

  it("sem job de geração, tema = título e contexto = sinopse", () => {
    expect(fallbackBriefing("Título", "Sinopse")).toEqual({ theme: "Título", context: "Sinopse" });
  });

  it("elenco vazio de baseline não conta como mudança e duplicatas somem", () => {
    expect(resolveRegenCast(["a", "a"], []).castIds).toEqual(["a"]);
    expect(resolveRegenCast(["a"], []).changed).toBe(false);
    expect(resolveRegenCast(["a"], ["a", "b"]).changed).toBe(true);
  });
});

describe("job de texto em aberto (criar e desfazer usam o mesmo critério)", () => {
  const regen = { regenerateText: { instruction: "" } };
  it("running ou failed com passo aberto bloqueiam; failed sem passo aberto e done não", () => {
    expect(openRegenerateTextJobId([{ id: "a", status: "running", settings: regen }], new Set())).toBe("a");
    expect(openRegenerateTextJobId([{ id: "b", status: "failed", settings: regen }], new Set(["b"]))).toBe("b");
    expect(openRegenerateTextJobId([{ id: "b", status: "failed", settings: regen }], new Set())).toBeNull();
    expect(openRegenerateTextJobId([{ id: "c", status: "done", settings: regen }], new Set(["c"]))).toBeNull();
  });
  it("jobs que não são de reescrita de texto são ignorados", () => {
    expect(openRegenerateTextJobId([{ id: "d", status: "running", settings: { parts: 3 } }], new Set())).toBeNull();
  });
});

describe("jobs auxiliares nunca são o briefing original", () => {
  it("só a geração e a reescrita contam como job de texto", () => {
    expect(isMainTextJob({ parts: 3 })).toBe(true);
    expect(isMainTextJob(null)).toBe(true);
    for (const flag of ["translationOnly", "narrationOnly", "ambientOnly", "musicOnly", "listenImagesOnly"]) expect(isMainTextJob({ parts: 0, [flag]: true })).toBe(false);
  });
});

describe("plano do modo ouvir com índices além do texto novo (mais curto)", () => {
  const body = "Um.\n\nDois.\n\nTrês.";
  const id = "11111111-1111-4111-8111-111111111111";
  const plan = { paragraphSeconds: null, images: [{ assetId: id, paragraph: 40, intimate: false }] };
  it("leitor, inventário e painel do admin limitam ao último parágrafo, sem lançar", () => {
    const r = buildListenReading({ body, assets: new Map([[id, { url: "u", kind: "listen_image" }]]), listenPlan: plan, narrationSeconds: 30 });
    expect(r?.images[0]?.paragraph).toBe(2);
    expect(listenInventory({ body, assets: [{ id, kind: "listen_image" }], listenPlan: plan }).listen).toEqual([2]);
    const l = layoutListenImages(body, [{ id, kind: "listen_image", path: "p" } as never], plan.images);
    expect(l[0]?.paragraphIndex).toBe(2);
  });
});
