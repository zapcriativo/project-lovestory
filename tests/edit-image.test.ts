import { describe, expect, it } from "vitest";
import { buildEditImagePrompt, checkEditInstruction, editAgeAllowed, layoutListenImages, pickPresentPeople, type EditPerson } from "@/lib/ai/edit-image";
import { parseEditModels } from "@/lib/ai/edit-models";
import { INTIMATE_EDIT_PROMPT_MAX } from "@/lib/venice/intimate-prompt";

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
  it("comum: instrução, contexto e regras fixas", () => {
    const p = buildEditImagePrompt({ instruction: "vestido vermelho", intimate: false, contextText: "Ela entrou no bar de vestido preto." });
    expect(p).toContain("vestido vermelho");
    expect(p).toContain("Ela entrou no bar");
    expect(p).toMatch(tail);
    expect(p).toContain("no nudity");
  });
  it("íntima: o contexto entra, mas sanitizado (texto explícito nunca vai); mantém as regras de imagem íntima", () => {
    const p = buildEditImagePrompt({ instruction: "luz mais quente", intimate: true, contextText: "Ela chupou ele devagar no quarto de hotel." });
    expect(p).not.toMatch(/chup/i);
    expect(p).toContain("quarto de hotel");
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
    const p = buildEditImagePrompt({ instruction: "x ".repeat(250), intimate: false, contextText: "palavra ".repeat(200) });
    expect(p.length).toBeLessThanOrEqual(INTIMATE_EDIT_PROMPT_MAX);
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
      contextText: "Ana e Beto jantam num terraço.",
      people: [ana, { ...beto, age: 19 }],
      currentImage: true,
      avatarsAttached: true,
    });
    expect(p).toContain("image 2 = Ana Souza");
    expect(p).toContain("image 3 = Beto Lima");
    expect(p).toContain("Exactly 2 people appear");
    expect(p).toContain("long dark hair");
    expect(p).toMatch(/dark, empty or corrupted/);
    expect(p).toContain("terraço");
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
    const p = buildEditImagePrompt({ instruction: "y ".repeat(250), intimate: true, contextText: "palavra ".repeat(300), people: [big, { ...big, name: "Outra" }], avatarsAttached: true });
    expect(p.length).toBeLessThanOrEqual(INTIMATE_EDIT_PROMPT_MAX);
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
