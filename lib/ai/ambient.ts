// Som ambiente da história (elevenlabs-sound-effects-v2 na fila de áudio da Venice). Regras puras, testáveis.
//
// O prompt sai, nesta ordem: do `ambient_prompt` (em inglês) que a IA escreveu na parte 1 do texto; do
// cenário da bíblia (`setting`, em pt-BR); da sinopse; e por fim de um ambiente genérico de quarto à noite.

/** Prefixo obrigatório: vem primeiro porque o prompt é cortado em AMBIENT_PROMPT_LIMIT caracteres. */
export const AMBIENT_PREFIX = "Seamless loopable ambience, no voices, no lyrics, no music with singing.";

/** Limite de prompt do elevenlabs-sound-effects-v2 (GET /models). */
export const AMBIENT_PROMPT_LIMIT = 450;

export const AMBIENT_FALLBACK = "soft intimate room ambience at night";

export function buildAmbientPrompt(source: { partPrompt?: string | null; setting?: string | null; synopsis?: string | null }): string {
  const clean = (s?: string | null) => (s ?? "").replace(/\s+/g, " ").trim();
  const part = clean(source.partPrompt);
  const setting = clean(source.setting);
  const synopsis = clean(source.synopsis);
  const body = part
    ? part
    : setting
      ? `Natural background sound of this place, no people talking: ${setting}`
      : synopsis
        ? `Natural background sound of the main place of this story, no people talking: ${synopsis}`
        : AMBIENT_FALLBACK;
  return `${AMBIENT_PREFIX} ${body}`.slice(0, AMBIENT_PROMPT_LIMIT).trim();
}
