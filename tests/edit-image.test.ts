import { describe, expect, it } from "vitest";
import { buildEditImagePrompt, checkEditInstruction, layoutListenImages } from "@/lib/ai/edit-image";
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
  it("íntima: não leva o texto do trecho, mantém as regras de imagem íntima", () => {
    const p = buildEditImagePrompt({ instruction: "luz mais quente", intimate: true, contextText: "texto explícito do trecho" });
    expect(p).not.toContain("texto explícito");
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
