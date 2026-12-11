import "server-only";
import { imageCostUsd } from "@/lib/ai/estimate";
import { SCENE_IMAGE_RESOLUTION } from "@/lib/ai/models";
import { failureKind, type ImageFailureKind } from "@/lib/ai/image-failure";
import { generateImageOnce, veniceModels, type VeniceImage } from "@/lib/venice/client";

// Imagem NÃO íntima gerada do zero (dez/2026): cena principal da geração, cenas do modo ouvir, CAPA (3:4) e AVATARES (1:1),
// todas pelo mesmo caminho, para o desenho ser o mesmo:
//  1. o Seedream (seedream-v5-5, 1K, safe_mode desligado), UMA tentativa;
//  2. borrada, bloqueada pela moderação ou erro: Qwen Image 3 Pro (uncensored), UMA tentativa;
//  3. falhou também: SceneImageError com o custo somado.
// Capa e avatares passam `model: veniceModels.image()` (VENICE_IMAGE_MODEL); cena e modo ouvir, o veniceModels.sceneImage().

export type SceneImageResult = {
  image: VeniceImage;
  model: string;
  /** true = o Seedream não deu e o Qwen gerou. */
  fallback: boolean;
  fallbackReason?: ImageFailureKind;
  costUsd: number;
};

export class SceneImageError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    readonly kind: ImageFailureKind,
    readonly model: string,
    /** Erro original da última tentativa (VeniceError com status, para as regras de nova tentativa). */
    readonly lastError?: unknown,
  ) {
    super(message);
    this.name = "SceneImageError";
  }
  get blurred() {
    return this.kind === "blurred";
  }
}

export async function generateSceneImage(
  prompt: string,
  { aspect, model, fallbackModel, negative }: { aspect: "16:9" | "1:1" | "3:4"; model?: string; fallbackModel?: string; negative?: string },
): Promise<SceneImageResult> {
  const primary = model || veniceModels.sceneImage();
  const secondary = fallbackModel || veniceModels.imageFallback();
  let spent = 0;
  let firstKind: ImageFailureKind | undefined;
  for (const current of [primary, secondary]) {
    try {
      const out = await generateImageOnce(prompt, { aspect, model: current, safeMode: false, resolution: SCENE_IMAGE_RESOLUTION, ...(negative ? { negative } : {}) });
      spent += imageCostUsd(current, out.billed);
      const [image] = out.images;
      if (!image) throw new Error("sem imagem");
      return { image, model: current, fallback: current !== primary, ...(firstKind ? { fallbackReason: firstKind } : {}), costUsd: spent };
    } catch (e) {
      const f = failureKind(e);
      spent += imageCostUsd(current, f.billed);
      if (current === primary) {
        firstKind = f.kind;
        if (f.kind === "error") console.error(`[scene-image] ${primary} falhou, usando ${secondary}:`, f.message);
        continue;
      }
      const message =
        f.kind === "blurred"
          ? "A Venice borrou a imagem da cena nos dois modelos."
          : f.kind === "blocked"
            ? "A moderação da Venice bloqueou a imagem da cena nos dois modelos."
            : f.message;
      throw new SceneImageError(message, spent, f.kind, current, e);
    }
  }
  /* inalcançável: o laço sempre devolve ou lança */
  throw new SceneImageError("Erro inesperado.", spent, "error", secondary);
}

export type ImageVariantsResult = {
  images: VeniceImage[];
  /** Modelo de cada imagem (o Qwen aparece quando o Seedream não deu). */
  models: string[];
  costUsd: number;
};

/**
 * `variants` imagens do mesmo prompt (capa e avatares: o admin escolhe entre 2), cada uma pelo caminho de
 * generateSceneImage (Seedream, e o Qwen se falhar). Em paralelo. Devolve as que saíram; se NENHUMA saiu, lança o
 * SceneImageError da primeira falha com o custo de todas somado.
 */
export async function generateImageVariants(
  prompt: string,
  { variants = 1, ...opts }: { aspect: "16:9" | "1:1" | "3:4"; variants?: number; model?: string; fallbackModel?: string; negative?: string },
): Promise<ImageVariantsResult> {
  const count = Math.max(1, Math.round(variants));
  const results = await Promise.allSettled(Array.from({ length: count }, () => generateSceneImage(prompt, opts)));
  const images: VeniceImage[] = [];
  const models: string[] = [];
  let costUsd = 0;
  let firstError: SceneImageError | undefined;
  for (const r of results) {
    if (r.status === "fulfilled") {
      images.push(r.value.image);
      models.push(r.value.model);
      costUsd += r.value.costUsd;
    } else if (r.reason instanceof SceneImageError) {
      costUsd += r.reason.costUsd;
      firstError ??= r.reason;
    } else {
      throw r.reason;
    }
  }
  if (!images.length && firstError) throw new SceneImageError(firstError.message, costUsd, firstError.kind, firstError.model, firstError.lastError);
  return { images, models, costUsd };
}
