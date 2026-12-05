import "server-only";
import { EDIT_MODEL_MAX_INPUT_IMAGES, withPoseReference } from "@/lib/ai/act-reference";
import { imageCostUsd } from "@/lib/ai/estimate";
import { editImagesDetailed, generateImagesDetailed, veniceModels, VeniceBlurredError, type VeniceImage } from "@/lib/venice/client";
import { buildIntimateEditPrompt, buildIntimatePrompt, INTIMATE_MIN_VISUAL_AGE, INTIMATE_NEGATIVE_PROMPT, type IntimateSubject } from "@/lib/venice/intimate-prompt";

// Imagem de cena de sexo (cena principal da geração e imagens íntimas do modo ouvir): UMA função para os dois.
//  1. Com avatar de todos os participantes (máx. 2): Qwen Edit Uncensored a partir dos avatares (Flux), safe_mode
//     desligado, prompt curto (buildIntimateEditPrompt, ≤ 1500 caracteres).
//     Regra de idade (decisão do PO, mais segura): o Qwen parte do ROSTO do avatar, e o "21 anos" do prompt é só texto.
//     Se QUALQUER participante tiver menos de 21 anos, ou idade desconhecida/nula (não confiável), o Qwen NÃO é usado:
//     vai direto ao Seedream, que gera do zero com a idade mínima 21 no texto (fallbackReason "age").
//  2. Sem avatar, com erro, recusa (422), limite/saldo, ou borrada duas vezes: Seedream gerando do zero, como antes
//     (buildIntimatePrompt, safe_mode desligado, rejectBlurred).
// O custo devolvido soma o que a Venice cobrou nas duas tentativas.

export type IntimateImageRequest = {
  /** Descrição visual do momento (passa pelos sanitizadores nos dois prompts). */
  scene: string;
  /** Descrição em inglês da posição (poseDescription); vazia = só a cena. */
  pose?: string;
  setting?: string;
  /** Participantes da cena (aparência e idade). O Qwen usa os 2 primeiros; o Seedream, todos. */
  subjects: IntimateSubject[];
  /**
   * Avatares (base64) dos participantes, na mesma ordem de `subjects`, só dos 2 primeiros. null/menos que o
   * necessário = vai direto ao Seedream.
   */
  avatars: string[] | null;
  /** "wide" = 16:9 (cena principal); "square" = 1:1 (modo ouvir). */
  format: "wide" | "square";
  /**
   * Imagem de referência de pose do ato (base64), já sorteada. Só vai ao Qwen, depois dos avatares (mesmo limite de
   * imagens do /image/multi-edit: 2 avatares + 1 referência = 3); o Seedream (sem edição) a ignora.
   */
  poseReference?: string | null;
  /** Modelos (padrão: os do ambiente). */
  editModel?: string;
  fallbackModel?: string;
};

export type IntimateImageResult = {
  image: VeniceImage;
  /** Modelo que gerou a imagem. */
  model: string;
  /** true = o Qwen não deu e o Seedream gerou do zero. */
  fallback: boolean;
  /** Por que o Qwen não foi usado (sem avatar, erro, borrada…); só quando `fallback`. Texto curto, sem dado técnico. */
  fallbackReason?: "no_avatar" | "error" | "blurred" | "age";
  /** A referência de pose foi enviada ao modelo que gerou a imagem (só no Qwen). */
  poseReferenceUsed: boolean;
  /** US$ cobrados pela Venice (Qwen + Seedream se houve fallback). */
  costUsd: number;
};

/** Falha das duas tentativas: leva o que já foi gasto (as borradas também custam). */
export class IntimateImageError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    readonly blurred: boolean,
    /** Modelo da última tentativa. */
    readonly model: string,
  ) {
    super(message);
    this.name = "IntimateImageError";
  }
}

/** Quantos avatares o Qwen recebe: os 2 primeiros participantes. */
export const INTIMATE_EDIT_MAX_IMAGES = 2;

/**
 * O Qwen só pode usar o avatar quando TODOS os participantes têm idade conhecida e ≥ 21 (INTIMATE_MIN_VISUAL_AGE):
 * o avatar de uma personagem de 18 a 20 anos (ou de idade desconhecida) não pode ser a base de uma cena de sexo.
 */
export function qwenAgeAllowed(subjects: readonly { age?: number | null }[]): boolean {
  return subjects.every((s) => {
    const age = typeof s.age === "number" ? s.age : Number.NaN;
    return Number.isFinite(age) && age >= INTIMATE_MIN_VISUAL_AGE;
  });
}

export async function generateIntimateImage(req: IntimateImageRequest): Promise<IntimateImageResult> {
  const editModel = req.editModel || veniceModels.intimateEdit();
  const fallbackModel = req.fallbackModel || veniceModels.intimateImage();
  const aspect = req.format === "square" ? "1:1" : "16:9";
  const needed = Math.min(INTIMATE_EDIT_MAX_IMAGES, req.subjects.length);
  const avatars = req.avatars ? req.avatars.slice(0, needed) : [];

  let editBilled = 0;
  let fallbackReason: IntimateImageResult["fallbackReason"] = "no_avatar";
  const ageOk = qwenAgeAllowed(req.subjects);
  if (!ageOk) fallbackReason = "age";
  if (ageOk && needed > 0 && avatars.length === needed) {
    try {
      const withRef = withPoseReference(avatars, req.poseReference, EDIT_MODEL_MAX_INPUT_IMAGES);
      const prompt = buildIntimateEditPrompt({ scene: req.scene, pose: req.pose, setting: req.setting, subjects: req.subjects, format: req.format, poseReference: withRef.referenceIndex !== null });
      const edited = await editImagesDetailed({ model: editModel, prompt, images: withRef.images, aspect, safeMode: false, rejectBlurred: true });
      const [image] = edited.images;
      if (image) return { image, model: edited.model, fallback: false, poseReferenceUsed: withRef.referenceIndex !== null, costUsd: imageCostUsd(editModel, edited.billed) };
      fallbackReason = "error";
    } catch (e) {
      if (e instanceof VeniceBlurredError) {
        editBilled += e.billed;
        fallbackReason = "blurred";
      } else {
        fallbackReason = "error";
        // Detalhe técnico só no log do servidor; a geração segue pelo Seedream.
        console.error("[intimate-image] edição falhou, usando o modelo de fallback:", e instanceof Error ? e.message : e);
      }
    }
  }
  const editCost = imageCostUsd(editModel, editBilled);

  const prompt = buildIntimatePrompt({ scene: req.scene, pose: req.pose, setting: req.setting, subjects: req.subjects, format: req.format });
  try {
    const generated = await generateImagesDetailed(prompt, {
      variants: 1,
      aspect,
      model: fallbackModel,
      safeMode: false,
      rejectBlurred: true,
      negative: INTIMATE_NEGATIVE_PROMPT,
    });
    const [image] = generated.images;
    const costUsd = editCost + imageCostUsd(fallbackModel, generated.billed);
    if (!image) throw new IntimateImageError("A Venice não devolveu a imagem íntima.", costUsd, false, fallbackModel);
    return { image, model: generated.model, fallback: true, fallbackReason, poseReferenceUsed: false, costUsd };
  } catch (e) {
    if (e instanceof IntimateImageError) throw e;
    if (e instanceof VeniceBlurredError) {
      throw new IntimateImageError(
        `A imagem íntima veio borrada pela Venice duas vezes (modelo ${fallbackModel}).`,
        editCost + imageCostUsd(fallbackModel, e.billed),
        true,
        fallbackModel,
      );
    }
    // Erro sem imagem cobrada no fallback; o que o Qwen já gastou entra no custo.
    throw new IntimateImageError(e instanceof Error ? e.message : "Erro inesperado.", editCost, false, fallbackModel);
  }
}
