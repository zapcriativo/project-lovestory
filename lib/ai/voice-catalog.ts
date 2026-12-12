// Lista unificada de vozes por modelo de TTS, com o custo estimado, para o admin comparar antes de narrar.
// Pura (sem banco nem API): as actions de lib/actions/voices.ts e do Prazer Guiado montam o retorno com isto.
import { ttsCostUsd, ttsPricePerMillionUsd } from "@/lib/ai/estimate";
import { modelRefusesExplicit, SELECTABLE_TTS_MODELS, voicesFor, type TtsFamily, type VoiceOption } from "@/lib/ai/voices";

export type VoiceModelGroup = {
  /** Id do modelo na Venice (o que se grava em stories.narrator_tts_model / guided_narrators.tts_model). */
  model: string;
  /** Rótulo curto para o agrupamento: "xAI", "ElevenLabs", "Gemini", "MiniMax". */
  label: string;
  family: TtsFamily;
  /** US$ por 1M de caracteres (tabela de preços do app, a mesma da Venice). */
  pricePerMillionUsd: number;
  /** Custo ESTIMADO de narrar a referência da tela (a história inteira, ou o catálogo do Prazer Guiado) neste modelo; igual para todas as vozes dele. */
  estimatedCostUsd: number;
  /** true = o modelo recusa texto sexual explícito (ElevenLabs e Gemini): a tela deve avisar. */
  refusesExplicit: boolean;
  voices: VoiceOption[];
};

/**
 * Um grupo por modelo selecionável (xAI, ElevenLabs, Gemini, MiniMax), com as vozes e o custo da referência.
 * `characters(model)` = caracteres que a referência envia àquele modelo (pode variar: marcas do xAI saem nos outros).
 */
export function voiceModelGroups(characters: (model: string) => number): VoiceModelGroup[] {
  return SELECTABLE_TTS_MODELS.map((m) => ({
    model: m.model,
    label: m.label,
    family: m.family,
    pricePerMillionUsd: ttsPricePerMillionUsd(m.model),
    estimatedCostUsd: ttsCostUsd(characters(m.model), m.model),
    refusesExplicit: modelRefusesExplicit(m.model),
    voices: [...voicesFor(m.model)],
  }));
}
