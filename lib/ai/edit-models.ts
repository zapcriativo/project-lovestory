import "server-only";
import { veniceEnabled, veniceGetJson, veniceModels } from "@/lib/venice/client";
import { imageCostUsd } from "@/lib/ai/estimate";
import { DEFAULT_INTIMATE_EDIT_MODEL } from "@/lib/ai/models";

// Modelos da Venice que servem para "Editar imagem" do modo ouvir (admin): editam a partir de imagens base.
// Lista vinda de GET /models (cache em memória de 10 min); se a API falhar ou não vier nada, lista fixa.

export type ImageEditModel = {
  id: string;
  label: string;
  priceUsd?: number;
  /** Sem filtro de nudez: o único tipo aceito em imagem íntima. */
  uncensored: boolean;
  /** Aceita várias imagens base (/image/multi-edit): imagem atual + avatares. */
  multiImage: boolean;
};

export const FALLBACK_EDIT_MODELS: ImageEditModel[] = [
  { id: DEFAULT_INTIMATE_EDIT_MODEL, label: "Qwen Edit Uncensored", priceUsd: 0.04, uncensored: true, multiImage: true },
];

const MULTI_IMAGE_RE = /qwen|nano-banana|seedream|flux|gpt-image|grok/i;

type RawModel = { id?: unknown; type?: unknown; model_spec?: Record<string, unknown> | null };

/** Interpreta a resposta de GET /models e fica só com os modelos de edição (puro, testado). */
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
    const pricing = (spec.pricing ?? {}) as { generation?: { usd?: unknown }; resolutions?: unknown };
    const usd = Number(pricing.generation?.usd);
    const constraints = (spec.constraints ?? {}) as { maxImages?: unknown };
    const max = Number(constraints.maxImages);
    out.push({
      id,
      label: name,
      priceUsd: Number.isFinite(usd) && usd > 0 ? usd : undefined,
      uncensored: /uncensored/i.test(id) || /uncensored/i.test(name) || traits.some((t) => /uncensored/i.test(t)),
      multiImage: Number.isFinite(max) && max > 0 ? max > 1 : MULTI_IMAGE_RE.test(id),
    });
  }
  return out.sort((a, b) => Number(b.uncensored) - Number(a.uncensored) || a.label.localeCompare(b.label));
}

let cache: { at: number; models: ImageEditModel[] } | null = null;
const TTL_MS = 10 * 60_000;

/** Modelos de edição de imagem disponíveis (cache de 10 min; falhou ou vazio = lista fixa). Sempre inclui o padrão. */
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
  if (!models.length) models = FALLBACK_EDIT_MODELS;
  const def = veniceModels.intimateEdit();
  if (!models.some((m) => m.id === def)) models = [...models, { id: def, label: def, priceUsd: imageCostUsd(def, 1), uncensored: true, multiImage: true }];
  cache = { at: Date.now(), models };
  return models;
}
