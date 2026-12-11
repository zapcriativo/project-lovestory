import "server-only";
import { veniceEnabled, veniceGetJson, veniceModels } from "@/lib/venice/client";
import { imageCostUsd } from "@/lib/ai/estimate";
import { INTIMATE_GENERATION_EDIT_PROMPT_MAX } from "@/lib/venice/intimate-prompt";

// Modelos da Venice que servem para "Editar imagem" do modo ouvir (admin): editam a partir de imagens base.
// Lista vinda de GET /models?type=inpaint (cache em memória de 10 min); se a API falhar ou não vier nada, lista fixa.
// "Sem censura" = `model_spec.uncensored === true` (a Venice marca assim; o id/nome quase nunca diz "uncensored").
// Preço = `pricing.inpaint.usd` (edição), ou `pricing.resolutions["1K"].usd`, ou `pricing.generation.usd`.

export type ImageEditModel = {
  id: string;
  label: string;
  priceUsd?: number;
  /** Sem filtro de nudez: o único tipo aceito em imagem íntima. */
  uncensored: boolean;
  /** Aceita várias imagens base (/image/multi-edit): imagem atual + avatares. */
  multiImage: boolean;
  /** US$ a mais por imagem base (pricing.inputImages.additional; ex. seedream-v5-5-edit 0,0102). */
  pricePerInputImageUsd?: number;
  /** Limite de caracteres do prompt (constraints.promptCharacterLimit); ausente = desconhecido. */
  promptLimit?: number;
  /** O padrão do servidor (o Seedream de edição mais barato): vem em 1º na lista, para o painel já selecioná-lo. */
  default?: boolean;
};

/** Lista fixa (GET /models falhou ou veio vazio): os principais modelos uncensored de edição, preços de dez/2026. */
export const FALLBACK_EDIT_MODELS: ImageEditModel[] = [
  { id: "seedream-v5-5-edit", label: "Seedream V5.5 Edit", priceUsd: 0.0255, pricePerInputImageUsd: 0.0102, uncensored: true, multiImage: true },
  { id: "qwen-image-2-1-turbo-edit", label: "Qwen Image 2.1 Turbo Edit", priceUsd: 0.02, uncensored: true, multiImage: true },
  { id: "qwen-image-3-edit", label: "Qwen Image 3 Edit", priceUsd: 0.04, pricePerInputImageUsd: 0.00345, uncensored: true, multiImage: true },
  { id: "qwen-image-3-pro-edit", label: "Qwen Image 3 Pro Edit", priceUsd: 0.05, pricePerInputImageUsd: 0.00345, uncensored: true, multiImage: true },
  { id: "seedream-v4-edit", label: "Seedream V4.5 Edit", priceUsd: 0.05, uncensored: true, multiImage: true },
];

const MULTI_IMAGE_RE = /qwen|nano-banana|seedream|flux|gpt-image|grok/i;

type RawModel = { id?: unknown; type?: unknown; model_spec?: Record<string, unknown> | null };

const usdOf = (v: unknown) => {
  const n = Number((v as { usd?: unknown } | undefined)?.usd);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};

/** Preço da edição em US$ (1K): pricing.inpaint → resolutions["1K"] → generation. */
function editPrice(pricing: Record<string, unknown>): number | undefined {
  const resolutions = (pricing.resolutions ?? {}) as Record<string, unknown>;
  return usdOf(pricing.inpaint) ?? usdOf(resolutions["1K"]) ?? usdOf(pricing.generation);
}

/**
 * Interpreta a resposta de GET /models e fica só com os modelos de edição (puro, testado). Ordem: sem censura antes,
 * do mais barato ao mais caro (sem preço por último), depois o nome.
 */
export function parseEditModels(json: unknown): ImageEditModel[] {
  const data = (json as { data?: unknown })?.data;
  if (!Array.isArray(data)) return [];
  const out: ImageEditModel[] = [];
  for (const m of data as RawModel[]) {
    const id = typeof m?.id === "string" ? m.id : "";
    if (!id) continue;
    const spec = (m.model_spec ?? {}) as Record<string, unknown>;
    const traits = Array.isArray(spec.traits) ? spec.traits.map(String) : [];
    const name = typeof spec.name === "string" && spec.name ? spec.name : id;
    const isEdit = m.type === "inpaint" || m.type === "edit" || /(^|-)edit(-|$)/i.test(id) || traits.some((t) => /edit/i.test(t));
    if (!isEdit || spec.offline === true) continue;
    const label = /edit|edi[cç][aã]o/i.test(name) ? name : `${name} (edição)`;
    const pricing = (spec.pricing ?? {}) as Record<string, unknown>;
    const perImage = usdOf((pricing.inputImages as { additional?: unknown } | undefined)?.additional);
    const constraints = (spec.constraints ?? {}) as { maxImages?: unknown; maxInputImages?: unknown; combineImages?: unknown; promptCharacterLimit?: unknown };
    const promptLimit = Number(constraints.promptCharacterLimit);
    const max = Number(constraints.maxInputImages ?? constraints.maxImages);
    out.push({
      id,
      label,
      priceUsd: editPrice(pricing),
      ...(Number.isFinite(promptLimit) && promptLimit > 0 ? { promptLimit } : {}),
      ...(perImage ? { pricePerInputImageUsd: Math.round(perImage * 10_000) / 10_000 } : {}),
      uncensored: spec.uncensored === true || /uncensored/i.test(id) || /uncensored/i.test(name) || traits.some((t) => /uncensored/i.test(t)),
      multiImage: Number.isFinite(max) && max > 0 ? max > 1 : constraints.combineImages === true || (constraints.combineImages === undefined && MULTI_IMAGE_RE.test(id)),
    });
  }
  return sortEditModels(out);
}

function sortEditModels(models: ImageEditModel[]) {
  const price = (m: ImageEditModel) => m.priceUsd ?? Number.POSITIVE_INFINITY;
  return [...models].sort((a, b) => Number(b.uncensored) - Number(a.uncensored) || price(a) - price(b) || a.label.localeCompare(b.label));
}

/**
 * Põe o padrão do servidor (`defaultId`) em 1º, marcado com `default: true` (o painel seleciona o 1º); se ele não
 * estiver na lista, entra com o preço da tabela. O resto mantém a ordem (sem censura, do mais barato).
 */
export function withDefaultEditModel(models: ImageEditModel[], defaultId: string): ImageEditModel[] {
  const found = models.find((m) => m.id === defaultId);
  const def: ImageEditModel = found
    ? { ...found, default: true }
    : { id: defaultId, label: defaultId, priceUsd: imageCostUsd(defaultId, 1), uncensored: true, multiImage: true, default: true };
  const rest = models
    .filter((m) => m.id !== defaultId)
    .map((m) => {
      const copy = { ...m };
      delete copy.default;
      return copy;
    });
  return [def, ...rest];
}

let cache: { at: number; models: ImageEditModel[] } | null = null;
const TTL_MS = 10 * 60_000;

/**
 * Modelos de edição de imagem disponíveis (cache de 10 min; falhou ou vazio = lista fixa). O padrão (Seedream de edição
 * mais barato para a imagem atual + 2 avatares, ou VENICE_INTIMATE_EDIT_MODEL) vem em 1º, com `default: true`.
 */
export async function getImageEditModels(): Promise<ImageEditModel[]> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.models;
  let models: ImageEditModel[] = [];
  if (veniceEnabled()) {
    try {
      models = parseEditModels(await veniceGetJson("/models?type=inpaint"));
    } catch (e) {
      console.error("[edit-models] não foi possível listar os modelos:", e instanceof Error ? e.message : e);
    }
  }
  // Modelo com prompt curto demais não carrega o bloco de estilo + as regras fixas (ex.: qwen-edit-uncensored, 1500): fica de fora.
  models = models.filter((m) => m.promptLimit === undefined || m.promptLimit >= INTIMATE_GENERATION_EDIT_PROMPT_MAX);
  if (!models.length) models = sortEditModels(FALLBACK_EDIT_MODELS);
  models = withDefaultEditModel(models, veniceModels.intimateEdit(1));
  cache = { at: Date.now(), models };
  return models;
}
