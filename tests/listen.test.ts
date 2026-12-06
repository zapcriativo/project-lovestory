import { describe, expect, it } from "vitest";
import {
  buildListenReading,
  estimateParagraphSeconds,
  listenImageTarget,
  listenImagesNeeded,
  listenMinGap,
  listenSlots,
  narrationMinutes,
  normalizeListenMoments,
  paragraphSecondsFromTimings,
  parseListenPlan,
  spreadPositions,
} from "@/lib/ai/listen";
import { estimateCostUsd, expectedIntimateListenImages, listenImagesCostUsd, newStoryListenImagesCostUsd, newStoryListenImagesCount } from "@/lib/ai/estimate";
import { sanitizeIntimateScene, buildIntimatePrompt, INTIMATE_NEGATIVE_PROMPT } from "@/lib/venice/intimate-prompt";
import { listenMomentsPrompt, sceneImagePrompt, SAFETY_RULES } from "@/lib/ai/prompts";

const increasing = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]);

describe("quantas imagens (~1 por minuto)", () => {
  it("meta = minutos arredondados, mínimo 3", () => {
    expect(listenImageTarget(5)).toBe(5);
    expect(listenImageTarget(10)).toBe(10);
    expect(listenImageTarget(15)).toBe(15);
    expect(listenImageTarget(7.4)).toBe(7);
    expect(listenImageTarget(7.5)).toBe(8);
    expect(listenImageTarget(2)).toBe(3);
    expect(listenImageTarget(0)).toBe(3);
  });

  it("N = meta − imagens que já existem, nunca negativo", () => {
    expect(listenImagesNeeded(10, 3)).toBe(7); // intensa de 10 min: cena + 2 íntimas
    expect(listenImagesNeeded(5, 2)).toBe(3);
    expect(listenImagesNeeded(3, 5)).toBe(0);
    expect(listenImagesNeeded(1, 0)).toBe(3);
  });

  it("minutos: duração gravada, ou o texto a 150 palavras por minuto", () => {
    expect(narrationMinutes({ narrationSeconds: 600, words: 99 })).toBe(10);
    expect(narrationMinutes({ narrationSeconds: null, words: 1500 })).toBe(10);
    expect(narrationMinutes({ narrationSeconds: 0, words: 0 })).toBe(0);
  });
});

describe("tempo por parágrafo", () => {
  const paragraphs = ["a".repeat(99), "b".repeat(99), "c".repeat(199), "d".repeat(99), "e".repeat(99)];

  it("exato: início do 1º pedido que cobre cada parágrafo, com os parágrafos do pedido repartidos pelo tamanho", () => {
    const plan = [{ paragraphs: [0, 0] as [number, number] }, { paragraphs: [1, 2] as [number, number] }, { paragraphs: [3, 4] as [number, number] }];
    const timings = [
      { start: 0, end: 10 },
      { start: 12, end: 42 },
      { start: 44, end: 64 },
    ];
    const secs = paragraphSecondsFromTimings(plan, timings, 5, paragraphs)!;
    expect(secs[0]).toBe(0);
    expect(secs[1]).toBe(12);
    // parágrafo 2 (199+1 de 300 no pedido): começa depois de 100/300 dos 30 s do pedido
    expect(secs[2]).toBe(22);
    expect(secs[3]).toBe(44);
    expect(secs[4]).toBe(54);
  });

  it("pedidos que repartem um parágrafo (narrador + fala) ficam no começo do 1º; resultado nunca diminui", () => {
    const plan = [{ paragraphs: [0, 1] as [number, number] }, { paragraphs: [1, 1] as [number, number] }, { paragraphs: [2, 3] as [number, number] }];
    const timings = [
      { start: 0, end: 8 },
      { start: 9, end: 12 },
      { start: 13, end: 25 },
    ];
    const secs = paragraphSecondsFromTimings(plan, timings, 4)!;
    expect(secs).toEqual([0, 4, 13, 19]);
    for (let i = 1; i < secs.length; i++) expect(secs[i]).toBeGreaterThanOrEqual(secs[i - 1]);
  });

  it("parágrafo sem pedido (título, texto de fora do plano) é interpolado entre os vizinhos e o fim da narração", () => {
    const plan = [{ paragraphs: [0, 0] as [number, number] }, { paragraphs: [3, 3] as [number, number] }];
    const timings = [
      { start: 0, end: 10 },
      { start: 30, end: 40 },
    ];
    expect(paragraphSecondsFromTimings(plan, timings, 6)).toEqual([0, 10, 20, 30, 33.33, 36.67]);
  });

  it("sem informação de parágrafos no plano: null", () => {
    expect(paragraphSecondsFromTimings([{}, {}], [{ start: 0, end: 1 }, { start: 1, end: 2 }], 3)).toBeNull();
    expect(paragraphSecondsFromTimings([], [], 0)).toBeNull();
  });

  it("estimado: proporcional ao tamanho do texto, crescente e começa em 0", () => {
    const secs = estimateParagraphSeconds(paragraphs, 100)!;
    expect(secs).toHaveLength(paragraphs.length);
    expect(secs[0]).toBe(0);
    expect(increasing(secs)).toBe(true);
    // 100 + 100 + 200 caracteres antes do parágrafo 3 de 600 no total
    expect(secs[3]).toBeCloseTo((400 / 600) * 100, 1);
    expect(secs[secs.length - 1]).toBeLessThan(100);
    expect(estimateParagraphSeconds([], 100)).toBeNull();
    expect(estimateParagraphSeconds(paragraphs, 0)).toBeNull();
  });
});

describe("distribuição dos momentos", () => {
  it("faixas espalhadas e crescentes, longe das imagens que já existem", () => {
    const slots = listenSlots({ count: 7, existing: [6, 20, 30], total: 40 });
    expect(slots).toHaveLength(7);
    expect(increasing(slots)).toBe(true);
    for (const s of slots) expect(Math.min(...[6, 20, 30].map((e) => Math.abs(s - e)))).toBeGreaterThanOrEqual(1);
    expect(slots[0]).toBeGreaterThanOrEqual(0);
    expect(slots[slots.length - 1]).toBeLessThanOrEqual(39);
  });

  it("sem imagens existentes, divide o texto em faixas iguais", () => {
    expect(listenSlots({ count: 4, existing: [], total: 40 })).toEqual([4, 14, 24, 34]);
    expect(listenSlots({ count: 0, existing: [], total: 40 })).toEqual([]);
  });

  it("pesos: parágrafos longos ocupam mais tempo", () => {
    const weights = [100, 1, 1, 1, 1, 1, 1, 1, 1, 1];
    const slots = listenSlots({ count: 2, existing: [], total: 10, weights });
    expect(slots[0]).toBe(0);
  });

  it("espaçamento: ao menos um parágrafo entre duas imagens, inclusive as existentes", () => {
    const out = spreadPositions([5, 5, 6, 7], [10], 20, 2);
    expect(increasing(out)).toBe(true);
    expect(out).toHaveLength(4);
    const all = [...out, 10].sort((a, b) => a - b);
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(2);
  });

  it("sem lugar para todas, entrega menos (nunca repete posição)", () => {
    const out = spreadPositions([0, 1, 2, 3, 4, 5], [], 4, 2);
    expect(out.length).toBeLessThanOrEqual(4);
    expect(new Set(out).size).toBe(out.length);
  });

  it("espaçamento mínimo cresce com o texto mas nunca passa de 6 nem fica abaixo de 2", () => {
    expect(listenMinGap(10, 10)).toBe(2);
    expect(listenMinGap(120, 6)).toBe(6);
  });
});

describe("momentos da IA (normalização)", () => {
  const base = { total: 40, existing: [6, 28], sampleParagraphs: 10, scene: { start: 20, end: 36 } };
  const raw = (xs: [number, string, string][]) => ({ moments: xs.map(([paragraph, kind, prompt]) => ({ paragraph, kind, prompt })) });

  it("devolve momentos crescentes e espalhados (a ordem da IA não importa)", () => {
    const slots = listenSlots({ count: 4, existing: base.existing, total: 40 });
    const ai = raw(slots.map((s, i) => [s, "scene", `moment ${i}`] as [number, string, string]).reverse());
    const out = normalizeListenMoments(ai, { ...base, count: 4, intensity: "media" });
    expect(out).toHaveLength(4);
    expect(increasing(out.map((m) => m.paragraph))).toBe(true);
    const all = [...out.map((m) => m.paragraph), ...base.existing].sort((a, b) => a - b);
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeGreaterThanOrEqual(2);
  });

  it("momento amontoado da IA volta para a faixa reservada", () => {
    const out = normalizeListenMoments(raw([[3, "scene", "a"], [3, "scene", "b"], [4, "scene", "c"], [4, "scene", "d"]]), { ...base, count: 4, intensity: "media" });
    expect(out).toHaveLength(4);
    expect(increasing(out.map((m) => m.paragraph))).toBe(true);
    expect(out[3].paragraph - out[0].paragraph).toBeGreaterThan(15);
  });

  it("intimate só dentro da cena principal e depois da amostra: fora vira scene (converted)", () => {
    const out = normalizeListenMoments(
      raw([
        [3, "intimate", "outside"],
        [14, "intimate", "before the scene"],
        [22, "intimate", "inside"],
        [34, "intimate", "inside end"],
      ]),
      { ...base, existing: [], count: 4, intensity: "intensa" },
    );
    for (const m of out) {
      const inside = m.paragraph >= 20 && m.paragraph <= 36;
      expect(m.kind).toBe(inside ? "intimate" : "scene");
      if (!inside) expect(m.converted).toBe(true);
    }
    expect(out.some((m) => m.kind === "intimate")).toBe(true);
    expect(out.some((m) => m.kind === "scene")).toBe(true);
  });

  it("intimate não vale antes do fim da amostra grátis, mesmo dentro da cena", () => {
    const out = normalizeListenMoments(raw([[5, "intimate", "x"], [8, "intimate", "y"], [14, "intimate", "z"]]), {
      ...base,
      existing: [],
      count: 3,
      sampleParagraphs: 20,
      scene: { start: 2, end: 36 },
      intensity: "media",
    });
    for (const m of out) if (m.paragraph < 20) expect(m.kind).toBe("scene");
  });

  it("leve: tudo scene, mesmo se a IA mandar intimate dentro da cena", () => {
    const out = normalizeListenMoments(raw([[22, "intimate", "a"], [26, "intimate", "b"], [31, "intimate", "c"]]), { ...base, existing: [], count: 3, intensity: "leve" });
    expect(out.every((m) => m.kind === "scene")).toBe(true);
    expect(out.every((m) => m.converted)).toBe(true);
  });

  it("sem cena detectada: tudo scene", () => {
    const out = normalizeListenMoments(raw([[22, "intimate", "a"], [31, "intimate", "b"]]), { ...base, existing: [], count: 2, intensity: "intensa", scene: null });
    expect(out.every((m) => m.kind === "scene")).toBe(true);
  });

  it("a IA devolveu menos: completa com a descrição mais próxima; devolveu lixo: erro", () => {
    const out = normalizeListenMoments(raw([[22, "scene", "only one"]]), { ...base, existing: [], count: 3, intensity: "media" });
    expect(out).toHaveLength(3);
    expect(out.every((m) => m.prompt === "only one")).toBe(true);
    expect(() => normalizeListenMoments({ moments: [{ paragraph: "x", prompt: "" }] }, { ...base, count: 2, intensity: "media" })).toThrow();
    expect(() => normalizeListenMoments("nada", { ...base, count: 2, intensity: "media" })).toThrow();
  });

  it("parágrafo fora do texto é limitado ao texto", () => {
    const out = normalizeListenMoments(raw([[999, "scene", "a"], [-4, "scene", "b"]]), { ...base, existing: [], count: 2, intensity: "leve" });
    for (const m of out) {
      expect(m.paragraph).toBeGreaterThanOrEqual(0);
      expect(m.paragraph).toBeLessThanOrEqual(39);
    }
  });
});

describe("prompts do modo ouvir", () => {
  const input = {
    paragraphs: ["Um.", "Dois.", "Três."],
    characters: [{ name: "Clara", age: 32, visual: "dark wavy hair" }],
    setting: "Paraty",
    existing: [1],
    targets: [0, 2],
    sampleParagraphs: 1,
  };

  it("mantém as regras de segurança, pede a quantidade exata e diz onde pode ser íntimo", () => {
    const messages = listenMomentsPrompt({ ...input, intensity: "intensa", scene: { start: 1, end: 2 } });
    const all = messages.map((m) => m.content).join("\n");
    expect(all).toContain(SAFETY_RULES);
    expect(all).toContain('EXATAMENTE 2 momentos em "moments"');
    expect(all).toContain("parágrafo-alvo: 0, 2");
    expect(all).toContain('"kind": "intimate"');
    expect(all).toContain("SEM close-up dos genitais");
    expect(all).toContain("dark wavy hair");
  });

  it("leve ou sem cena: só scene, sem instrução íntima", () => {
    for (const messages of [listenMomentsPrompt({ ...input, intensity: "leve", scene: { start: 1, end: 2 } }), listenMomentsPrompt({ ...input, intensity: "media", scene: null })]) {
      const all = messages.map((m) => m.content).join("\n");
      expect(all).toContain('sempre "kind": "scene"');
      expect(all).not.toContain("SEM close-up dos genitais");
      expect(all).toContain(SAFETY_RULES);
    }
  });

  it("imagem quadrada: cena e íntima mantêm as regras (21+, negativo contra menores, sem close/penetração/fluidos)", () => {
    const scene = sceneImagePrompt("walking by the sea", { characters: [{ name: "Clara", visual: "dark hair" }], setting: "Paraty" }, "square");
    expect(scene).toMatch(/Square/);
    expect(scene).toMatch(/clearly adults/);
    expect(sceneImagePrompt("x", { characters: [], setting: "" })).toMatch(/Horizontal/);

    const intimate = buildIntimatePrompt({ scene: "a couple entwined, a teen girl, penetration, cum", subjects: [{ name: "Clara", age: 19, visual: "dark hair" }], format: "square" });
    expect(intimate).toMatch(/Square composition/);
    expect(intimate).not.toMatch(/Horizontal/);
    expect(intimate).toMatch(/over 21/);
    expect(intimate).toMatch(/21 years old/);
    expect(intimate).toMatch(/no close-up of genitals, no penetration in the foreground, no bodily fluids/);
    expect(intimate).not.toMatch(/teen|penetration, cum/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/minor/);
    expect(INTIMATE_NEGATIVE_PROMPT).toMatch(/genital close-up/);
    expect(sanitizeIntimateScene("a schoolgirl")).not.toMatch(/school/);
  });
});

describe("contrato do leitor (listen)", () => {
  const body = ["Parágrafo zero.", "Parágrafo um.", "{{asset:AAAA0000-0000-0000-0000-000000000001}}", "Parágrafo dois.", "Parágrafo três.", "{{asset:AAAA0000-0000-0000-0000-000000000002}}", "Parágrafo quatro.", "Parágrafo cinco."].join("\n\n");
  const assets = new Map([
    ["aaaa0000-0000-0000-0000-000000000001", { url: "https://x/cena.webp", kind: "image" }],
    ["aaaa0000-0000-0000-0000-000000000002", { url: "https://x/intima.webp", kind: "intimate_image" }],
    ["bbbb0000-0000-0000-0000-000000000001", { url: "https://x/ouvir1.webp", kind: "listen_image" }],
    ["bbbb0000-0000-0000-0000-000000000002", { url: "https://x/ouvir2.webp", kind: "listen_image" }],
    ["cccc0000-0000-0000-0000-000000000001", { url: "https://x/musica.m4a", kind: "music" }],
  ]);
  const seconds = [0, 10, 20, 30, 40, 50];

  it("une as imagens do texto e as do modo ouvir por parágrafo, com atSeconds e intimate", () => {
    const listen = buildListenReading({
      body,
      assets,
      listenPlan: {
        paragraphSeconds: seconds,
        estimated: false,
        images: [
          { assetId: "bbbb0000-0000-0000-0000-000000000002", paragraph: 4, intimate: true },
          { assetId: "bbbb0000-0000-0000-0000-000000000001", paragraph: 0, intimate: false },
        ],
      },
      narrationSeconds: 60,
    })!;
    expect(listen.images.map((i) => i.url)).toEqual([
      "https://x/ouvir1.webp", // parágrafo 0
      "https://x/cena.webp", // depois do parágrafo 1
      "https://x/intima.webp", // depois do parágrafo 3
      "https://x/ouvir2.webp", // parágrafo 4
    ]);
    expect(listen.images.map((i) => i.paragraph)).toEqual([0, 1, 3, 4]);
    expect(listen.images.map((i) => i.atSeconds)).toEqual([0, 10, 30, 40]);
    expect(listen.images.map((i) => i.intimate)).toEqual([false, false, true, true]);
    expect(listen.paragraphSeconds).toEqual(seconds);
    expect(listen.estimated).toBe(false);
    expect(JSON.stringify(listen)).not.toContain("musica");
  });

  it("sem listen_plan: só as existentes, com tempo estimado se há narração", () => {
    const listen = buildListenReading({ body, assets, listenPlan: null, narrationSeconds: 120 })!;
    expect(listen.images).toHaveLength(2);
    expect(listen.estimated).toBe(true);
    expect(listen.paragraphSeconds).toHaveLength(6);
    expect(listen.images[0].atSeconds).toBe(listen.paragraphSeconds![1]);
    expect(increasing(listen.paragraphSeconds!.slice(1))).toBe(true);
  });

  it("sem listen_plan e sem narração: atSeconds e paragraphSeconds null", () => {
    const listen = buildListenReading({ body, assets, listenPlan: null, narrationSeconds: null })!;
    expect(listen.paragraphSeconds).toBeNull();
    expect(listen.images.every((i) => i.atSeconds === null)).toBe(true);
  });

  it("tempos de outro texto (tamanho diferente) viram estimativa", () => {
    const listen = buildListenReading({ body, assets, listenPlan: { paragraphSeconds: [0, 1, 2], estimated: false, images: [] }, narrationSeconds: 60 })!;
    expect(listen.estimated).toBe(true);
    expect(listen.paragraphSeconds).toHaveLength(6);
  });

  it("null quando não há nenhuma imagem; imagem de plano sem arquivo assinado fica de fora", () => {
    expect(buildListenReading({ body: "Um.\n\nDois.", assets, listenPlan: null, narrationSeconds: 30 })).toBeNull();
    const listen = buildListenReading({
      body: "Um.\n\nDois.",
      assets,
      listenPlan: { paragraphSeconds: [0, 5], estimated: false, images: [{ assetId: "ffff0000-0000-0000-0000-000000000000", paragraph: 1, intimate: false }] },
      narrationSeconds: 30,
    });
    expect(listen).toBeNull();
  });

  it("listen_plan malformado não derruba o leitor", () => {
    expect(parseListenPlan("x")).toBeNull();
    expect(parseListenPlan([1])).toBeNull();
    expect(parseListenPlan({ images: [{ nada: 1 }], paragraphSeconds: ["a"] })).toEqual({ paragraphSeconds: null, estimated: false, images: [] });
    expect(buildListenReading({ body, assets, listenPlan: { images: "x" }, narrationSeconds: null })!.images).toHaveLength(2);
  });
});

describe("custo das imagens do modo ouvir", () => {
  it("texto dos momentos + cena no modelo de cena + íntimas no modelo de edição", () => {
    expect(listenImagesCostUsd({ count: 0 })).toBe(0);
    // 7 novas, 4 íntimas: 3 × 0,03 (cena, flux-2-pro) + 4 × 0,04 (íntima, qwen-edit-uncensored) + 0,01; a capa (image) não entra
    expect(listenImagesCostUsd({ count: 7, intimateCount: 4 }, { image: "flux-2-pro", sceneImage: "flux-2-pro", intimateEdit: "qwen-edit-uncensored" })).toBeCloseTo(0.26, 5);
    expect(listenImagesCostUsd({ count: 3, intimateCount: 9 }, { image: "flux-2-pro", sceneImage: "flux-2-pro", intimateEdit: "qwen-edit-uncensored" })).toBeCloseTo(0.13, 5);
    // A geração do zero não entra na estimativa; sem sceneImage/intimateEdit: padrões seedream-v5-5 (0,0255) e o Seedream
    // de edição mais barato para 2 avatares + referência (seedream-v4-edit, 0,05)
    expect(listenImagesCostUsd({ count: 3, intimateCount: 1 }, { image: "flux-2-pro", intimateImage: "seedream-v4" })).toBeCloseTo(0.01 + 2 * 0.0255 + 0.05, 5);
    expect(listenImagesCostUsd({ count: 3, intimateCount: 0 }, { image: "flux-2-pro" })).toBeCloseTo(0.01 + 3 * 0.0255, 5);
    // modelo de cena trocado por env: usa o preço dele
    expect(listenImagesCostUsd({ count: 3, intimateCount: 0 }, { sceneImage: "seedream-v4" })).toBeCloseTo(0.16, 5);
  });

  it("intimas esperadas: leve 0; média ~30%; intensa ~65%", () => {
    expect(expectedIntimateListenImages("leve", 10)).toBe(0);
    expect(expectedIntimateListenImages("media", 10)).toBe(3);
    expect(expectedIntimateListenImages("intensa", 7)).toBe(5);
  });

  it("história nova: só com imagens e narração; desconta a de cena e as íntimas que a geração já faz", () => {
    expect(newStoryListenImagesCostUsd({ minutes: 10, intensity: "intensa", images: false, narration: true })).toBe(0);
    expect(newStoryListenImagesCostUsd({ minutes: 10, intensity: "intensa", images: true, narration: false })).toBe(0);
    const intensa = newStoryListenImagesCostUsd({ minutes: 10, intensity: "intensa", images: true, narration: true });
    // 10 min = 10 imagens; a de cena + 4 íntimas (1 por ato, padrão) já existem: 5 novas
    expect(newStoryListenImagesCount({ minutes: 10, intensity: "intensa", images: true, narration: true })).toBe(5);
    expect(newStoryListenImagesCount({ minutes: 10, intensity: "intensa", images: true, narration: true, acts: 6 })).toBe(3);
    expect(newStoryListenImagesCount({ minutes: 10, intensity: "leve", images: true, narration: true })).toBe(8);
    // atos cobrem o alvo de ~1/min: nenhuma extra
    expect(newStoryListenImagesCount({ minutes: 5, intensity: "intensa", images: true, narration: true, acts: 6 })).toBe(0);
    expect(intensa).toBeGreaterThan(0.1);
    expect(intensa).toBeLessThan(0.3);
    const base = { minutes: 10, images: true, ambient: false, intensity: "intensa" };
    const withNarration = estimateCostUsd({ ...base, narration: true });
    const withoutNarration = estimateCostUsd({ ...base, narration: false });
    expect(withNarration).toBeGreaterThan(withoutNarration + intensa); // narração + imagens do modo ouvir
  });
});
