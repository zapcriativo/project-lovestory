import "server-only";
import sharp from "sharp";
import { guidedPaletteFromLuma } from "@/lib/guided/image";

// Prazer Guiado: conversão das ilustrações (preto sobre branco, como o modelo gera) para as cores do site (fundo roxo
// quase preto, traços rosa claro; cores em lib/guided/image.ts). Determinística e sem custo de IA. Roda no servidor com
// `sharp` (o mesmo que o Next já usa; funciona na Vercel). Saída sempre PNG sem perdas, para o fundo ficar uniforme.

/** Marca no nome do arquivo de uma ilustração que já passou pela conversão (ou já nasceu escura): `atos/<id>-<ts>-dk.png`. */
export const GUIDED_DARK_MARK = "-dk";
export const isMarkedDark = (path: string | null | undefined): boolean => Boolean(path && path.includes(`${GUIDED_DARK_MARK}.`));

/** Maior lado da saída (a Venice entrega 1K; isto só protege a memória com uploads enormes). */
const MAX_SIDE = 2048;

export type GuidedPaletteResult =
  | { converted: true; bytes: Buffer; mime: "image/png" }
  | { converted: false; bytes: Uint8Array; mime: string };

/**
 * Converte a imagem para a paleta do Prazer Guiado. IDEMPOTENTE: se o fundo já é escuro, devolve a MESMA imagem
 * (`converted: false`), então converter duas vezes nunca estraga nada. Lança erro se não for uma imagem legível.
 * `mime` é o da imagem de entrada (devolvido como está quando não converte).
 */
export async function toGuidedPalette(input: Uint8Array, mime: string): Promise<GuidedPaletteResult> {
  const grey = await sharp(input, { limitInputPixels: 100_000_000 })
    .rotate() // respeita a orientação EXIF de uploads
    .resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true })
    .flatten({ background: "#ffffff" }) // transparência vira branco (fundo claro de referência)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height, channels } = grey.info;
  const luma = channels === 1 ? new Uint8Array(grey.data.buffer, grey.data.byteOffset, grey.data.byteLength) : Uint8Array.from({ length: width * height }, (_, i) => grey.data[i * channels]);
  const mapped = guidedPaletteFromLuma(luma);
  if (!mapped.converted) return { converted: false, bytes: input, mime };
  const png = await sharp(Buffer.from(mapped.rgb.buffer, mapped.rgb.byteOffset, mapped.rgb.byteLength), { raw: { width, height, channels: 3 } })
    .png({ compressionLevel: 9 })
    .toBuffer();
  return { converted: true, bytes: png, mime: "image/png" };
}
