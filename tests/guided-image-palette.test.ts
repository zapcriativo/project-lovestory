import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { GUIDED_ACT_NEGATIVE, GUIDED_ACT_STYLE, GUIDED_BG_HEX, GUIDED_LINE_HEX, guidedActImagePrompt, guidedPaletteFromLuma, hexToRgb } from "@/lib/guided/image";
import { isMarkedDark, toGuidedPalette } from "@/lib/guided/image-palette";

const BG = [...hexToRgb(GUIDED_BG_HEX)];
const LINE = [...hexToRgb(GUIDED_LINE_HEX)];
const W = 64;

/** Arte sintética como o modelo entrega: fundo branco (com ruído leve opcional), uma linha preta e uma de cinza (antialiasing). */
function lineArt({ noise = false, fmt = "png" as "png" | "webp" | "jpeg" } = {}) {
  const px = Buffer.alloc(W * W * 3, 255);
  const set = (x: number, y: number, v: number) => px.fill(v, (y * W + x) * 3, (y * W + x) * 3 + 3);
  if (noise) for (let i = 0; i < W * W; i++) px.fill(250 + (i % 6), i * 3, i * 3 + 3);
  for (let x = 8; x < 56; x++) {
    set(x, 20, 0); // traço preto
    set(x, 40, 128); // meio-tom do antialiasing
  }
  const img = sharp(px, { raw: { width: W, height: W, channels: 3 } });
  return fmt === "png" ? img.png().toBuffer() : fmt === "webp" ? img.webp({ lossless: true }).toBuffer() : img.jpeg({ quality: 100 }).toBuffer();
}

async function pixels(bytes: Uint8Array) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const at = (x: number, y: number) => [...data.subarray((y * info.width + x) * 3, (y * info.width + x) * 3 + 3)];
  return { at, info };
}

describe("cores do Prazer Guiado", () => {
  it("o fundo é o --color-night do site e o traço é rosa quase branco", () => {
    expect(GUIDED_BG_HEX).toBe("#1a0f16");
    expect(BG).toEqual([26, 15, 22]);
    expect(GUIDED_LINE_HEX).toBe("#fbe6ee");
    expect(LINE).toEqual([251, 230, 238]);
  });

  it("converte preto sobre branco: fundo exato, traço exato, meio-tom entre os dois", async () => {
    const r = await toGuidedPalette(await lineArt(), "image/png");
    expect(r.converted).toBe(true);
    expect(r.mime).toBe("image/png");
    const p = await pixels(r.bytes);
    expect(p.info.width).toBe(W);
    expect(p.at(0, 0)).toEqual(BG);
    expect(p.at(W - 1, W - 1)).toEqual(BG);
    expect(p.at(30, 20)).toEqual(LINE);
    const mid = p.at(30, 40);
    for (let c = 0; c < 3; c++) {
      expect(mid[c]).toBeGreaterThan(Math.min(BG[c], LINE[c]));
      expect(mid[c]).toBeLessThan(Math.max(BG[c], LINE[c]));
    }
  });

  it("ruído leve no fundo branco vira fundo uniforme", async () => {
    const r = await toGuidedPalette(await lineArt({ noise: true }), "image/png");
    const p = await pixels(r.bytes);
    for (const [x, y] of [[0, 0], [5, 7], [63, 0], [10, 60], [33, 33]]) expect(p.at(x, y)).toEqual(BG);
    expect(p.at(30, 20)).toEqual(LINE);
  });

  it("é idempotente: converter o resultado não muda nada", async () => {
    const first = await toGuidedPalette(await lineArt(), "image/png");
    const second = await toGuidedPalette(first.bytes, first.mime);
    expect(second.converted).toBe(false);
    expect(second.mime).toBe("image/png");
    expect(Buffer.from(second.bytes).equals(Buffer.from(first.bytes))).toBe(true);
  });

  it("imagem que já tem fundo escuro é devolvida como está", async () => {
    const dark = await sharp({ create: { width: 16, height: 16, channels: 3, background: GUIDED_BG_HEX } }).webp().toBuffer();
    const r = await toGuidedPalette(dark, "image/webp");
    expect(r.converted).toBe(false);
    expect(r.mime).toBe("image/webp");
    expect(r.bytes).toBe(dark);
  });

  it("aceita WEBP e JPEG de entrada (a Venice devolve WEBP) e transparência vira fundo", async () => {
    for (const fmt of ["webp", "jpeg"] as const) {
      const r = await toGuidedPalette(await lineArt({ fmt }), `image/${fmt}`);
      expect(r.converted).toBe(true);
      const p = await pixels(r.bytes);
      expect(p.at(0, 0)).toEqual(BG);
      const l = p.at(30, 20);
      expect(l[0]).toBeGreaterThan(240);
    }
    const alpha = await sharp({ create: { width: 16, height: 16, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } }).png().toBuffer();
    const r = await toGuidedPalette(alpha, "image/png");
    expect(r.converted).toBe(true);
    expect((await pixels(r.bytes)).at(3, 3)).toEqual(BG);
  });

  it("lança erro com bytes que não são imagem (o chamador mantém a original)", async () => {
    await expect(toGuidedPalette(new Uint8Array([1, 2, 3, 4]), "image/png")).rejects.toThrow();
  });

  it("guidedPaletteFromLuma: tudo branco vira fundo; luminância baixa não é tocada", () => {
    const white = new Uint8Array(100).fill(255);
    white[0] = 0;
    const r = guidedPaletteFromLuma(white);
    expect(r.converted).toBe(true);
    expect([...r.rgb.subarray(3, 6)]).toEqual(BG);
    expect([...r.rgb.subarray(0, 3)]).toEqual(LINE);
    expect(guidedPaletteFromLuma(new Uint8Array(100).fill(20)).converted).toBe(false);
    expect(guidedPaletteFromLuma(new Uint8Array(0)).converted).toBe(false);
  });

  it("a marca '-dk' no caminho identifica a imagem já convertida", () => {
    expect(isMarkedDark("atos/abc-123-dk.png")).toBe(true);
    expect(isMarkedDark("atos/abc-123.webp")).toBe(false);
    expect(isMarkedDark(null)).toBe(false);
  });
});

describe("prompt da ilustração (segurança e estilo para o modelo)", () => {
  it("segue pedindo preto sobre branco ao modelo (a cor final vem do servidor)", () => {
    expect(GUIDED_ACT_STYLE).toMatch(/black ink line art on a pure white background/i);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/\bcolor\b/);
  });

  it("mantém as regras de segurança: adultos, sem genitália, sem texto, sem violência", () => {
    const prompt = guidedActImagePrompt({ name: "x", image_prompt: "woman kneeling in front of a man, intimate", furniture: ["cama"] });
    expect(prompt).toMatch(/no genitals/i);
    expect(prompt).toMatch(/no text/i);
    expect(prompt).toMatch(/adult/i);
    expect(prompt).toMatch(/faces are hidden/i);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/genitals/);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/child, minor/);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/violence/);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/text, letters/);
  });
});
