import "server-only";
import { EDIT_MODEL_MAX_INPUT_IMAGES, withPoseReference } from "@/lib/ai/act-reference";
import { imageCostUsd } from "@/lib/ai/estimate";
import { SCENE_IMAGE_RESOLUTION } from "@/lib/ai/models";
import { failureKind, type ImageFailureKind } from "@/lib/ai/image-failure";
import { editImagesDetailed, generateImageOnce, veniceModels, type VeniceImage } from "@/lib/venice/client";
import { buildIntimateEditPrompt, buildIntimatePrompt, intimateEditPromptLimit, INTIMATE_MIN_VISUAL_AGE, INTIMATE_NEGATIVE_PROMPT, type IntimateSubject } from "@/lib/venice/intimate-prompt";

// Imagem de cena de sexo (cena principal da geração e imagens íntimas do modo ouvir): UMA função para os dois.
// Ordem decidida em dez/2026 (tudo em 1K, safe_mode desligado, UMA tentativa por modelo):
//  1. Seedream, o mais barato para o número de imagens base (pickCheapestSeedream):
//     - com avatar de todos os participantes (máx. 3: casal ou ménage) e TODOS com idade conhecida ≥ 21: EDIÇÃO a partir dos avatares
//       (+ referência de pose do ato, se houver), prompt curto (buildIntimateEditPrompt). 1 imagem base: seedream-v5-5-edit;
//       2 ou 3 avatares (com ou sem referência de pose): seedream-v4-edit (preços de 11/12/2026, ver pickCheapestSeedream).
//       Regra de idade (decisão do PO, mais segura): a edição parte do ROSTO do avatar, e o "21 anos" do prompt é só
//       texto. Se QUALQUER participante tiver menos de 21 anos, ou idade desconhecida/nula, o avatar NÃO é usado.
//     - sem avatar ou pela idade: GERA DO ZERO (seedream-v5-5) com o prompt completo (idade mínima 21 no texto).
//  2. Borrada (x-venice-is-blurred), bloqueada (x-venice-is-content-violation, 422 ou sem imagem) ou erro: Qwen Image 3
//     Pro, editando dos MESMOS avatares (qwen-image-3-pro-edit) ou gerando do zero (qwen-image-3-pro), como no passo 1.
//  3. Falhou também: IntimateImageError com o custo somado (as borradas/bloqueadas cobradas entram).

export type IntimateImageRequest = {
  /** Descrição visual do momento (passa pelos sanitizadores nos dois prompts). */
  scene: string;
  /** Descrição em inglês da posição (poseDescription); vazia = só a cena. */
  pose?: string;
  setting?: string;
  /** Participantes da cena (aparência e idade). A edição usa os 3 primeiros; o prompt do zero, todos. */
  subjects: IntimateSubject[];
  /**
   * Avatares (base64) dos participantes, na mesma ordem de `subjects`, só dos 3 primeiros. null/menos que o
   * necessário = gera do zero.
   */
  avatars: string[] | null;
  /** "wide" = 16:9 (cena principal); "square" = 1:1 (modo ouvir). */
  format: "wide" | "square";
  /**
   * Imagem de referência de pose do ato (base64), já sorteada. Só vai na edição, depois dos avatares (2 avatares +
   * 1 referência = 3, o limite do qwen-image-3-pro-edit; com 3 avatares ela não cabe e é ignorada); gerando do zero ela é ignorada.
   */
  poseReference?: string | null;
  /** Paleta da história (art_direction) e enquadramento desta imagem (compositionFor "intimate"); só estilo/câmera. */
  palette?: string | null;
  /** Cor e luz do momento (`mood_light`, só cor/luz): ajusta a paleta nesta imagem. */
  mood?: string | null;
  shot?: string | null;
  /** Modelos fixos (padrão: o Seedream mais barato e o Qwen Image 3 Pro, ou os do ambiente). Para testes/ajustes. */
  editModel?: string;
  generateModel?: string;
  fallbackEditModel?: string;
  fallbackModel?: string;
};

/**
 * Por que a imagem não saiu da 1ª opção ideal (Seedream editando a partir dos avatares):
 *  - "no_avatar" / "age": gerada do zero (falta avatar / participante < 21 ou de idade desconhecida);
 *  - "blurred" / "blocked" / "error": o Seedream veio borrado, bloqueado pela moderação ou deu erro, e o Qwen gerou.
 */
export type IntimateFallbackReason = "no_avatar" | "age" | ImageFailureKind;

export type IntimateImageResult = {
  image: VeniceImage;
  /** Modelo que gerou a imagem. */
  model: string;
  /** "edit" = a partir dos avatares; "generate" = do zero. */
  mode: "edit" | "generate";
  /** true = não saiu do Seedream editando a partir dos avatares (gerada do zero e/ou pelo Qwen). */
  fallback: boolean;
  /**
   * Motivo do `fallback` (só quando `fallback`): o Qwen gerou → "blurred" | "blocked" | "error" (o que houve com o
   * Seedream); o Seedream gerou do zero → "no_avatar" | "age".
   */
  fallbackReason?: IntimateFallbackReason;
  /** Gerada do zero: por quê ("no_avatar" | "age"); só quando `mode` = "generate". */
  scratchReason?: "no_avatar" | "age";
  /** O Qwen Image 3 Pro (2ª opção) gerou a imagem. */
  usedFallbackModel: boolean;
  /** A referência de pose foi enviada ao modelo que gerou a imagem (só na edição). */
  poseReferenceUsed: boolean;
  /** US$ cobrados pela Venice (Seedream + Qwen se houve fallback). */
  costUsd: number;
};

/** Falha das duas tentativas: leva o que já foi gasto (as borradas/bloqueadas cobradas também). */
export class IntimateImageError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    readonly blurred: boolean,
    /** Modelo da última tentativa. */
    readonly model: string,
    /** O que houve na última tentativa. */
    readonly kind: ImageFailureKind = blurred ? "blurred" : "error",
  ) {
    super(message);
    this.name = "IntimateImageError";
  }
}

/**
 * Quantos avatares a edição recebe: até 3 participantes (casal = 2; ménage = 3). Com 3 avatares não sobra lugar para
 * a referência de pose (limite de 3 do Qwen Image 3 Pro Edit, EDIT_MODEL_MAX_INPUT_IMAGES): ela fica de fora
 * (withPoseReference) e a pose vai só no texto. O Seedream de edição aceita mais (v5-5-edit 10, v4-edit 14).
 */
export const INTIMATE_EDIT_MAX_IMAGES = 3;

/**
 * O avatar só pode ser a base da cena quando TODOS os participantes têm idade conhecida e ≥ 21 (INTIMATE_MIN_VISUAL_AGE):
 * o avatar de uma personagem de 18 a 20 anos (ou de idade desconhecida) não pode ser a base de uma cena de sexo.
 * (Nome histórico: valia para o Qwen Edit; hoje vale para qualquer edição a partir dos avatares.)
 */
export function qwenAgeAllowed(subjects: readonly { age?: number | null }[]): boolean {
  return subjects.every((s) => {
    const age = typeof s.age === "number" ? s.age : Number.NaN;
    return Number.isFinite(age) && age >= INTIMATE_MIN_VISUAL_AGE;
  });
}

/** Alias com o nome atual. */
export const avatarAgeAllowed = qwenAgeAllowed;

export async function generateIntimateImage(req: IntimateImageRequest): Promise<IntimateImageResult> {
  const aspect = req.format === "square" ? "1:1" : "16:9";
  const needed = Math.min(INTIMATE_EDIT_MAX_IMAGES, req.subjects.length);
  const avatars = req.avatars ? req.avatars.slice(0, needed) : [];
  const ageOk = qwenAgeAllowed(req.subjects);
  const canEdit = ageOk && needed > 0 && avatars.length === needed;
  const scratchReason: IntimateImageResult["scratchReason"] = canEdit ? undefined : ageOk ? "no_avatar" : "age";

  // Uma tentativa num modelo: devolve a imagem ou o que deu errado (com o custo cobrado).
  type Attempt = { ok: true; image: VeniceImage; model: string; costUsd: number } | { ok: false; kind: ImageFailureKind; model: string; costUsd: number; message: string };
  let attempt: (model: string) => Promise<Attempt>;
  let poseReferenceUsed = false;
  let primary: string;
  let secondary: string;

  if (canEdit) {
    const withRef = withPoseReference(avatars, req.poseReference, EDIT_MODEL_MAX_INPUT_IMAGES);
    const images = withRef.images;
    poseReferenceUsed = withRef.referenceIndex !== null;
    primary = req.editModel || veniceModels.intimateEdit(images.length);
    secondary = req.fallbackEditModel || veniceModels.imageFallbackEdit();
    // Um prompt só para os dois modelos: cabe no menor limite (2000; 1500 se algum for o qwen-edit-uncensored).
    const limit = Math.min(intimateEditPromptLimit(primary), intimateEditPromptLimit(secondary));
    const prompt = buildIntimateEditPrompt({ scene: req.scene, pose: req.pose, setting: req.setting, subjects: req.subjects, format: req.format, poseReference: poseReferenceUsed, palette: req.palette, mood: req.mood, shot: req.shot }, limit);
    attempt = async (model) => {
      try {
        const edited = await editImagesDetailed({ model, prompt, images, aspect, safeMode: false, rejectBlurred: true, attempts: 1, resolution: SCENE_IMAGE_RESOLUTION });
        const [image] = edited.images;
        const costUsd = imageCostUsd(model, edited.billed, images.length);
        return image ? { ok: true, image, model, costUsd } : { ok: false, kind: "blocked", model, costUsd, message: "A Venice não devolveu a imagem íntima." };
      } catch (e) {
        const f = failureKind(e);
        return { ok: false, kind: f.kind, model, costUsd: imageCostUsd(model, f.billed, images.length), message: f.message };
      }
    };
  } else {
    const prompt = buildIntimatePrompt({ scene: req.scene, pose: req.pose, setting: req.setting, subjects: req.subjects, format: req.format, palette: req.palette, mood: req.mood, shot: req.shot });
    primary = req.generateModel || veniceModels.intimateImage();
    secondary = req.fallbackModel || veniceModels.imageFallback();
    attempt = async (model) => {
      try {
        const generated = await generateImageOnce(prompt, { aspect, model, safeMode: false, negative: INTIMATE_NEGATIVE_PROMPT, resolution: SCENE_IMAGE_RESOLUTION });
        const [image] = generated.images;
        const costUsd = imageCostUsd(model, generated.billed);
        return image ? { ok: true, image, model, costUsd } : { ok: false, kind: "blocked", model, costUsd, message: "A Venice não devolveu a imagem íntima." };
      } catch (e) {
        const f = failureKind(e);
        return { ok: false, kind: f.kind, model, costUsd: imageCostUsd(model, f.billed), message: f.message };
      }
    };
  }

  const mode = canEdit ? "edit" : "generate";
  const first = await attempt(primary);
  if (first.ok) {
    return {
      image: first.image,
      model: first.model,
      mode,
      fallback: !canEdit,
      ...(scratchReason ? { fallbackReason: scratchReason, scratchReason } : {}),
      usedFallbackModel: false,
      poseReferenceUsed,
      costUsd: first.costUsd,
    };
  }
  // Detalhe técnico só no log do servidor; a geração segue pelo Qwen.
  if (first.kind === "error") console.error(`[intimate-image] ${primary} falhou, usando ${secondary}:`, first.message);
  const second = await attempt(secondary);
  const costUsd = first.costUsd + second.costUsd;
  if (second.ok) {
    return {
      image: second.image,
      model: second.model,
      mode,
      fallback: true,
      fallbackReason: first.kind,
      ...(scratchReason ? { scratchReason } : {}),
      usedFallbackModel: true,
      poseReferenceUsed,
      costUsd,
    };
  }
  const message =
    second.kind === "blurred"
      ? `A imagem íntima veio borrada pela Venice (modelos ${primary} e ${secondary}).`
      : second.kind === "blocked"
        ? `A moderação da Venice bloqueou a imagem íntima (modelos ${primary} e ${secondary}).`
        : second.message;
  throw new IntimateImageError(message, costUsd, second.kind === "blurred", second.model, second.kind);
}
