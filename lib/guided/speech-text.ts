// Texto que vai para o TTS de uma fala do Prazer Guiado (puro e testável).
// xAI: a fala inteira em <soft>…</soft> (entrega suave, tag de embrulho do xAI) com as marcas [breath]/[sigh]/[moan]/
// [pause] no lugar em que estão. Outros modelos não entendem as marcas: saem do texto.

import { ttsFamily } from "@/lib/ai/voices";

const MARKS = /\[(breath|sigh|moan|pause)\]/g;

export function guidedTtsText(text: string, model: string): string {
  const clean = text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
  if (!clean) return "";
  if (ttsFamily(model) === "xai") return `<soft>${clean}</soft>`;
  return clean.replace(MARKS, " ").replace(/\s+/g, " ").trim();
}

/** Caracteres cobrados de uma lista de falas (para a estimativa antes de narrar). */
export function guidedTtsCharacters(texts: readonly string[], model: string): number {
  return texts.reduce((sum, t) => sum + guidedTtsText(t, model).length, 0);
}
