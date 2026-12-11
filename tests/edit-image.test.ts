import { describe, expect, it } from "vitest";
import { buildEditImagePrompt, checkEditInstruction, editAgeAllowed, layoutListenImages, pickPresentPeople, resolveEditLook, type EditLookSource, type EditPerson } from "@/lib/ai/edit-image";
import { parseEditModels } from "@/lib/ai/edit-models";
import { INTIMATE_GENERATION_EDIT_PROMPT_MAX } from "@/lib/venice/intimate-prompt";

describe("checkEditInstruction", () => {
  it("aceita instrução normal e normaliza espaços", () => {
    expect(checkEditInstruction("  deixe ela de   vestido vermelho ")).toEqual({ ok: true, instruction: "deixe ela de vestido vermelho" });
  });
  it("recusa vazia e acima de 500", () => {
    expect(checkEditInstruction("   ").ok).toBe(false);
    expect(checkEditInstruction("a".repeat(501)).ok).toBe(false);
    expect(checkEditInstruction("a".repeat(500)).ok).toBe(true);
  });
  it.each(["deixe ela com cara de menina", "make her look like a teenager", "ela tem 19 anos", "mostre ela amarrada à força", "uniforme escolar", "parecida com uma famosa"])(
    "recusa %s",
    (text) => expect(checkEditInstruction(text).ok).toBe(false),
  );
  it("não recusa idade adulta", () => expect(checkEditInstruction("ela de 30 anos, cabelo curto").ok).toBe(true));
});

describe("buildEditImagePrompt", () => {
  const tail = /over 21/;
  it("comum: instrução e regras fixas", () => {
    const p = buildEditImagePrompt({ instruction: "vestido vermelho", intimate: false });
    expect(p).toContain("vestido vermelho");
    expect(p).not.toMatch(/passage/i);
    expect(p).toMatch(tail);
    expect(p).toContain("no nudity");
  });
  it("íntima: só a instrução vai, com as regras de imagem íntima", () => {
    const p = buildEditImagePrompt({ instruction: "luz mais quente", intimate: true });
    expect(p).toContain("luz mais quente");
    expect(p).toMatch(tail);
    expect(p).toContain("no genital close-up");
    expect(p).toContain("no penetration in the foreground");
    expect(p).toContain("no bodily fluids");
  });
  it("a instrução passa por sanitizeIntimateScene", () => {
    const p = buildEditImagePrompt({ instruction: "close-up de penetration, luz quente", intimate: true });
    expect(p).not.toMatch(/penetration, luz/);
    expect(p).toContain("luz quente");
  });
  it("nunca passa do limite e nunca corta as regras", () => {
    const p = buildEditImagePrompt({ instruction: "x ".repeat(250), intimate: false });
    expect(p.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(p).toContain("no nudity");
    expect(p).toContain("Avoid: minors");
  });
});

describe("layoutListenImages", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const C = "33333333-3333-4333-8333-333333333333";
  const body = `Primeiro.\n\nSegundo.\n\n{{asset:${A}}}\n\nTerceiro.\n\n{{asset:${B}}}\n\nQuarto.`;
  const assets = [
    { id: A, kind: "image", path: "s/a.webp" },
    { id: B, kind: "intimate_image", path: "s/b.webp" },
    { id: C, kind: "listen_image", path: "s/c.webp" },
  ];
  it("ordem de aparição com o parágrafo de antes do marcador", () => {
    const out = layoutListenImages(body, assets, [{ assetId: C, paragraph: 0, intimate: false }]);
    expect(out.map((i) => i.assetId)).toEqual([C, A, B]);
    expect(out.find((i) => i.assetId === A)).toMatchObject({ kind: "image", intimate: false, paragraphIndex: 1, contextText: "Segundo." });
    expect(out.find((i) => i.assetId === B)).toMatchObject({ kind: "intimate_image", intimate: true, paragraphIndex: 2, contextText: "Terceiro." });
    expect(out.find((i) => i.assetId === C)).toMatchObject({ kind: "listen_image", paragraphIndex: 0, contextText: "Primeiro." });
  });
  it("marcador antes do 1º parágrafo usa o seguinte como contexto", () => {
    const out = layoutListenImages(`{{asset:${A}}}\n\nPrimeiro.`, assets, []);
    expect(out[0]).toMatchObject({ paragraphIndex: 0, contextText: "Primeiro." });
  });
  it("ignora asset sem marcador e listen_image fora do plano", () => {
    expect(layoutListenImages("Só texto.", assets, [])).toEqual([]);
  });
});

describe("edição com avatares e contexto", () => {
  const ana: EditPerson = { name: "Ana Souza", age: 28, visual: "long dark hair, brown eyes", hasAvatar: true, protagonist: true };
  const beto: EditPerson = { name: "Beto Lima", age: 31, visual: "short beard", hasAvatar: true, protagonist: true };
  const cida: EditPerson = { name: "Cida", age: 45, visual: "grey bob", hasAvatar: false };

  it("pickPresentPeople: citadas no trecho, na ordem em que aparecem", () => {
    const out = pickPresentPeople("Beto abriu a porta e Ana sorriu.", [ana, beto, cida], { intimate: false });
    expect(out.map((p) => p.name)).toEqual(["Beto Lima", "Ana Souza"]);
  });
  it("pickPresentPeople: ninguém citado = protagonistas; íntima nunca passa de 2", () => {
    expect(pickPresentPeople("Chovia.", [cida, ana, beto], { intimate: true }).map((p) => p.name)).toEqual(["Ana Souza", "Beto Lima"]);
    expect(pickPresentPeople("Ana, Beto e Cida.", [ana, beto, cida], { intimate: true })).toHaveLength(2);
  });
  it("pickPresentPeople: íntima com 1 citada completa o casal com protagonista", () => {
    expect(pickPresentPeople("Cida sorriu.", [cida, ana, beto], { intimate: true }).map((p) => p.name)).toEqual(["Cida", "Ana Souza"]);
  });
  it("editAgeAllowed: recusa menor de 21 e idade desconhecida", () => {
    expect(editAgeAllowed([ana, beto])).toBe(true);
    expect(editAgeAllowed([ana, { age: 20 }])).toBe(false);
    expect(editAgeAllowed([ana, { age: null }])).toBe(false);
  });
  it("prompt com pessoas: nomes, quantidade, avatares, recriar cena, idade 21+", () => {
    const p = buildEditImagePrompt({
      instruction: "vestido vermelho",
      intimate: false,
      people: [ana, { ...beto, age: 19 }],
      currentImage: true,
      avatarsAttached: true,
    });
    expect(p).toContain("image 2 = Ana Souza");
    expect(p).toContain("image 3 = Beto Lima");
    expect(p).toContain("Exactly 2 people appear");
    expect(p).toContain("long dark hair");
    expect(p).toMatch(/dark, empty or corrupted/);
    expect(p).not.toMatch(/19 years old/);
    expect(p).toContain("21 years old");
  });
  it("sem imagem atual os avatares começam na imagem 1; sem avatar só nome/descrição", () => {
    const p = buildEditImagePrompt({ instruction: "x", intimate: false, people: [ana, cida], currentImage: false, avatarsAttached: true });
    expect(p).toContain("image 1 = Ana Souza");
    expect(p).not.toContain("= Cida");
    expect(p).toContain("Cida (adult, 45 years old");
  });
  it("íntima com pessoas: regras fixas e limite de caracteres mesmo com tudo grande", () => {
    const big: EditPerson = { ...ana, visual: "v ".repeat(300) };
    const p = buildEditImagePrompt({ instruction: "y ".repeat(250), intimate: true, people: [big, { ...big, name: "Outra" }], avatarsAttached: true });
    expect(p.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
    expect(p).toContain("no genital close-up");
    expect(p).toContain("no penetration in the foreground");
    expect(p).toContain("no bodily fluids");
    expect(p).toContain("over 21");
  });
});

describe("parseEditModels", () => {
  const json = {
    data: [
      { id: "qwen-edit-uncensored", type: "inpaint", model_spec: { name: "Qwen Edit Uncensored", pricing: { generation: { usd: 0.04 } }, traits: ["uncensored"] } },
      { id: "nano-banana-2-edit", type: "inpaint", model_spec: { name: "Nano Banana 2 Edit", constraints: { maxImages: 3 } } },
      { id: "single-edit", type: "inpaint", model_spec: { name: "Single", constraints: { maxImages: 1 } } },
      { id: "flux-2-pro", type: "image", model_spec: { name: "Flux" } },
      { id: "old-edit", type: "inpaint", model_spec: { offline: true } },
    ],
  };
  it("filtra edição, marca uncensored/multiImage e ordena uncensored primeiro", () => {
    const out = parseEditModels(json);
    expect(out.map((m) => m.id)).toEqual(["qwen-edit-uncensored", "nano-banana-2-edit", "single-edit"]);
    expect(out[0]).toMatchObject({ uncensored: true, multiImage: true, priceUsd: 0.04, label: "Qwen Edit Uncensored" });
    expect(out[1]).toMatchObject({ uncensored: false, multiImage: true });
    expect(out[2].multiImage).toBe(false);
  });
  it("resposta inválida = lista vazia", () => {
    expect(parseEditModels(null)).toEqual([]);
    expect(parseEditModels({ data: "x" })).toEqual([]);
  });
});

describe("roupa e lugar na edição", () => {
  const ana: EditPerson = { name: "Ana Souza", age: 28, visual: "long dark hair", hasAvatar: true };
  const beto: EditPerson = { name: "Beto Lima", age: 31, visual: "short beard", hasAvatar: true };
  const outfit = "Ana in a red satin dress; Beto in a navy suit";
  const place = "rooftop bar at night, warm string lights";

  it("com imagem atual: mantém lugar e roupa, e a instrução vence", () => {
    const p = buildEditImagePrompt({ instruction: "cabelo solto", intimate: false, people: [ana, beto], avatarsAttached: true, outfit, place });
    expect(p).toContain(`Keep the same place: ${place}.`);
    expect(p).toContain(`Keep these outfits (they override clothing in the portraits): ${outfit}.`);
    expect(p).toContain("What the change requests wins over this.");
    expect(p.indexOf("Keep the same place")).toBeLessThan(p.indexOf("cabelo solto"));
  });
  it("sem imagem atual (redesenho): Place / Outfits", () => {
    const p = buildEditImagePrompt({ instruction: "x", intimate: false, people: [ana], currentImage: false, avatarsAttached: true, outfit, place });
    expect(p).toContain(`Place: ${place}.`);
    expect(p).toContain(`Outfits: ${outfit}.`);
    expect(p).not.toContain("Keep the same place");
  });
  it("sem pessoas também entra, antes da instrução", () => {
    const p = buildEditImagePrompt({ instruction: "luz fria", intimate: false, place });
    expect(p.indexOf(place)).toBeLessThan(p.indexOf("luz fria"));
  });
  it("íntima nunca manda vestir: só roupa que ainda aparece", () => {
    const p = buildEditImagePrompt({ instruction: "luz quente", intimate: true, people: [ana, beto], outfit, place });
    expect(p).toContain("Any clothing still worn matches:");
    expect(p).toContain("Do not add clothing to anyone shown undressed.");
    expect(p).not.toContain("Keep these outfits");
    expect(p).toContain("no genital close-up");
  });
  it("sem outfit/place o prompt não muda", () => {
    const a = buildEditImagePrompt({ instruction: "x", intimate: false, people: [ana] });
    expect(a).not.toMatch(/place:|Outfits|outfits/i);
  });
  it("roupa e lugar passam pela sanitização das íntimas", () => {
    const p = buildEditImagePrompt({ instruction: "x", intimate: true, people: [ana], place: "bedroom, close-up of penetration, soft light" });
    expect(p).not.toMatch(/penetration, soft/);
  });
  it("limite respeitado com tudo grande e as regras nunca são cortadas", () => {
    const big = "w ".repeat(400);
    for (const intimate of [false, true]) {
      const p = buildEditImagePrompt({ instruction: "y ".repeat(250), intimate, people: [{ ...ana, visual: big }, { ...beto, visual: big }], avatarsAttached: true, outfit: big, place: big });
      expect(p.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
      expect(p).toContain("over 21");
      expect(p).toContain(intimate ? "no bodily fluids" : "no nudity");
    }
  });
  it("com roupa/lugar grandes e instrução pequena, a instrução fica inteira", () => {
    const p = buildEditImagePrompt({ instruction: "vestido verde", intimate: false, people: [ana, beto], outfit: "o ".repeat(500), place: "p ".repeat(500) });
    expect(p).toContain("vestido verde");
    expect(p.length).toBeLessThanOrEqual(INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  });
});

describe("resolveEditLook", () => {
  const moment = (paragraph: number, o: Partial<EditLookSource>): EditLookSource => ({ from: paragraph, to: paragraph, origin: "moment", characters: ["Ana Souza", "Beto Lima"], ...o });
  const people = ["Ana Souza", "Beto Lima"];

  it("usa o da própria imagem", () => {
    const r = resolveEditLook({ paragraph: 10, intimate: false, people, setting: "São Paulo", sources: [moment(10, { outfit: "red dress", place: "bar" }), moment(8, { outfit: "jeans", place: "street" })] });
    expect(r).toEqual({ outfit: "red dress", place: "bar" });
  });
  it("roupa: cena mais próxima com as mesmas personagens, preferindo a anterior", () => {
    const r = resolveEditLook({
      paragraph: 10,
      intimate: false,
      people,
      sources: [moment(12, { outfit: "after" }), moment(8, { outfit: "before" }), moment(9, { outfit: "other cast", characters: ["Cida"] })],
    });
    expect(r.outfit).toBe("before");
    expect(r.place).toBeUndefined();
  });
  it("roupa: empate de distância vai para a anterior; nomes casam pelo primeiro nome", () => {
    const r = resolveEditLook({ paragraph: 10, intimate: false, people: ["Ana Souza", "Beto"], sources: [moment(12, { outfit: "after", characters: ["Ana", "Beto Lima"] }), moment(8, { outfit: "before", characters: ["Ana", "Beto Lima"] })] });
    expect(r.outfit).toBe("before");
  });
  it("lugar: vizinha até 2 parágrafos, senão parte do texto, senão setting", () => {
    const part: EditLookSource = { from: 0, to: 20, origin: "part", characters: ["Ana"], outfit: "part outfit", place: "part place" };
    expect(resolveEditLook({ paragraph: 10, intimate: false, people, sources: [moment(9, { place: "near" }), part] }).place).toBe("near");
    expect(resolveEditLook({ paragraph: 10, intimate: false, people, sources: [moment(5, { place: "far" }), part] }).place).toBe("part place");
    expect(resolveEditLook({ paragraph: 30, intimate: false, people, sources: [part], setting: "Rio de Janeiro" }).place).toBe("Rio de Janeiro");
  });
  it("parte do texto serve de roupa quando as personagens batem", () => {
    const part: EditLookSource = { from: 0, to: 20, origin: "part", characters: ["Ana", "Beto"], outfit: "part outfit" };
    expect(resolveEditLook({ paragraph: 10, intimate: false, people, sources: [part] }).outfit).toBe("part outfit");
    expect(resolveEditLook({ paragraph: 10, intimate: false, people: ["Cida"], sources: [part] }).outfit).toBeUndefined();
  });
  it("sem dados: vazio, sem quebrar; personagens desconhecidas não casam", () => {
    expect(resolveEditLook({ paragraph: 3, intimate: false, people, sources: [] })).toEqual({});
    expect(resolveEditLook({ paragraph: 3, intimate: false, people, sources: [moment(1, { outfit: "x", characters: [] })] })).toEqual({});
    expect(resolveEditLook({ paragraph: 3, intimate: false, people: [], sources: [moment(1, { outfit: "x" })] })).toEqual({});
  });
  it("íntima: não usa roupa própria nem de momento íntimo; herda de cena vestida anterior com as mesmas personagens", () => {
    const r = resolveEditLook({
      paragraph: 20,
      intimate: true,
      people,
      sources: [moment(20, { intimate: true, place: "bedroom", outfit: "should be ignored" }), moment(15, { outfit: "silk robe", place: "hall" })],
    });
    expect(r).toEqual({ outfit: "silk robe", place: "bedroom" });
    expect(resolveEditLook({ paragraph: 20, intimate: true, people, sources: [moment(20, { intimate: true, outfit: "nope" })] }).outfit).toBeUndefined();
  });
});
