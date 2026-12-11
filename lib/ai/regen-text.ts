// "Gerar novo texto com IA" (admin): regras puras. O texto do ORIGINAL é reescrito do zero (bíblia + partes) com o ELENCO
// ATUAL da história (o que está ligado a ela agora, não o do job original). Título, sinopse, slug, tags, personagens,
// capa, imagens e narração não mudam; só `story_contents.body` (o anterior fica em `story_text_backups`).

import { checkRegenInstruction } from "@/lib/ai/image-regen";

/** Instrução extra opcional do admin (até 500 caracteres; mesma validação das outras instruções de admin). */
export function checkTextInstruction(raw: unknown) {
  return checkRegenInstruction(raw);
}

/** Elenco que o job usa: SEMPRE os ids ligados à história agora (sem repetir). `changed` = difere do elenco do job original. */
export function resolveRegenCast(currentIds: readonly string[], originalIds: readonly string[] | null | undefined) {
  const castIds = [...new Set(currentIds)];
  const before = new Set(originalIds ?? []);
  const changed = before.size > 0 && (castIds.length !== before.size || castIds.some((id) => !before.has(id)));
  return { castIds, changed };
}

/** Contexto da bíblia numa reescrita: o do briefing original + a história atual (enredo a manter) + a instrução do admin. */
export function regenContext(o: { context: string; title: string; synopsis: string; instruction: string }): string {
  return [
    o.context.trim(),
    `REESCRITA do texto de uma história que já existe. Título atual: "${o.title}". Sinopse atual: ${o.synopsis || "(sem sinopse)"}. Mantenha o enredo e o tom, escrevendo tudo de novo para o ELENCO listado (nomes, idades, personalidade e aparência exatos); use SÓ essas personagens, sem criar nenhuma nova.`,
    o.instruction ? `Instrução extra do editor (vale sob as regras de segurança): ${o.instruction}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** Briefing de reescrita quando a história nasceu sem job (escrita à mão): título como tema, sinopse como contexto. */
export function fallbackBriefing(title: string, synopsis: string) {
  return { theme: title, context: synopsis };
}

export type TextRegenWarningFlags = {
  castChanged: boolean;
  hasNarration: boolean;
  hasImages: boolean;
  hasAmbientScenes: boolean;
  translationLanguages: readonly string[];
};

/** Avisos (pt-BR) para o admin: o que ficou dessincronizado com o texto novo. Nada é apagado. */
export function textRegenWarnings(f: TextRegenWarningFlags): string[] {
  const w: string[] = [];
  if (f.hasNarration) w.push("A narração foi gravada sobre o texto antigo e precisa ser refeita (renarrar).");
  if (f.hasImages) w.push("As imagens da cena, as íntimas e as do modo ouvir foram geradas sobre o texto antigo: os marcadores no texto não existem mais no texto novo; refaça ou reposicione as imagens.");
  if (f.hasAmbientScenes) w.push("O plano do som ambiente por trecho foi limpo (dependia dos parágrafos antigos); gere o ambiente por trecho de novo.");
  if (f.translationLanguages.length) w.push(`As traduções (${f.translationLanguages.join(", ")}) ficam desatualizadas: traduza de novo.`);
  w.push("A marcação da cena principal e os tempos por parágrafo foram zerados; a análise da cena íntima precisa ser refeita junto com a narração.");
  if (f.castChanged) w.push("O elenco mudou desde a geração original: o título, a sinopse e a chamada continuam os de antes e podem citar personagens antigas; revise-os.");
  return w;
}
