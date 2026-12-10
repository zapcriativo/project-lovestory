// Texto que vai para o TTS de uma fala do Prazer Guiado (puro e testável: tests/guided-speech.test.ts).
//
// O que o xAI (tts-xai-v1) aceita, conferido na documentação dele e na da Venice (dez/2026):
//   - marcas soltas `[pause]`, `[long-pause]`, `[breath]`, `[inhale]`, `[exhale]`, `[sigh]`, `[laugh]`... e, de fato usada nos
//     contos, `[moan]` (não documentada: sai como um gemido curto);
//   - marcas de embrulho `<soft>`, `<whisper>`, `<loud>`, `<slow>`, `<fast>`, `<emphasis>`, `<higher-pitch>`, `<lower-pitch>`,
//     que podem ser empilhadas (`<slow><soft>…</soft></slow>`) e funcionam melhor em frases inteiras.
//   Não existe marca própria de "gemido alto" nem de "gemido sussurrado": `[moan_loud]` vira `<loud>[moan]</loud>` e
//   `[moan_whisper]` vira `<whisper>[moan]</whisper>` (a voz do gemido muda, o som é o mesmo `[moan]`). Convém pôr uma
//   interjeição curta ao lado ("Ah… [moan_whisper]"): wrapper sozinho em volta de uma marca é o ponto menos garantido.
//   As marcas `[playmusic]`/`[pausemusic]` e os silêncios `[pauseXs]` (X = segundos, feitos pelo player, sem áudio) nunca
//   chegam aqui: a fala já foi dividida nelas e `stripMusicTags` tira qualquer resto (lib/guided/tags.ts).
//
// Menos robótico (decisões desta versão):
//   - `<soft>` só em fala íntima (instrução, incentivo, preenchimento, brinquedo, transição, final). Introdução e "pular"
//     saem sem embrulho (são animadas), e uma fala com 2+ "!" também. Cada fala pode forçar `soft` ou `plain` (`delivery`).
//   - `<soft>` nunca envolve um `<loud>`: o trecho alto fica de fora e os lados continuam suaves.
//   - Pontuação vira pausa: "……" (2 reticências) → `[pause]`, "………" ou mais → `[long-pause]`. Uma "…" simples fica como
//     está (o modelo já hesita naturalmente) e pausa marcada no fim do pedido é descartada (a ponta é aparada).
// Outros modelos de TTS não entendem as marcas: elas saem do texto.

import { ttsFamily } from "@/lib/ai/voices";
import type { GuidedDelivery, GuidedLineKind } from "@/lib/guided/options";
import { splitGuidedMusicTags, stripMusicTags } from "@/lib/guided/tags";

const ALL_MARKS = /\[(breath|sigh|moan|moan_loud|moan_whisper|pause|long-pause)\]/g;

/** Tipos que saem em <soft> por padrão (intimidade). Introdução e "pular" são animadas: sem embrulho. */
const SOFT_KINDS: ReadonlySet<GuidedLineKind> = new Set(["instrucao", "incentivo", "continuar", "brinquedo", "transicao", "final"]);

export type GuidedTtsOptions = { kind?: GuidedLineKind; delivery?: GuidedDelivery };

/** Entrega efetiva da fala: sem `kind` (prévia da voz) mantém o <soft> de sempre. */
export function resolveGuidedDelivery(text: string, { kind, delivery = "auto" }: GuidedTtsOptions = {}): "soft" | "plain" {
  if (delivery === "soft" || delivery === "plain") return delivery;
  if (!kind) return "soft";
  if (!SOFT_KINDS.has(kind)) return "plain";
  return (text.match(/!/g) ?? []).length >= 2 ? "plain" : "soft";
}

function mapPauses(text: string): string {
  return text
    .replace(/…{3,}/g, " [long-pause] ")
    .replace(/…{2}/g, " [pause] ")
    .replace(/(\[(?:long-)?pause\]\s*){2,}/g, "[pause] ")
    .replace(/(?:\s*\[(?:long-)?pause\])+\s*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function wrapSoft(text: string): string {
  return text
    .split(/(<loud>.*?<\/loud>)/)
    .map((chunk) => {
      if (chunk.startsWith("<loud>")) return chunk;
      const t = chunk.trim();
      return /[\p{L}\p{N}]|\[(?:breath|sigh|moan)\]/u.test(t) ? `<soft>${t}</soft>` : t;
    })
    .filter(Boolean)
    .join(" ");
}

export function guidedTtsText(text: string, model: string, opts: GuidedTtsOptions = {}): string {
  const clean = stripMusicTags(text.replace(/<[^>]*>/g, " "));
  if (!clean) return "";
  if (ttsFamily(model) !== "xai") return clean.replace(ALL_MARKS, " ").replace(/\s+/g, " ").trim();
  const body = mapPauses(clean)
    .replace(/\[moan_whisper\]/g, "<whisper>[moan]</whisper>")
    .replace(/\[moan_loud\]/g, "<loud>[moan]</loud>");
  return resolveGuidedDelivery(clean, opts) === "soft" ? wrapSoft(body) : body;
}

export type GuidedTtsPart = { text: string; music: "play" | "pause" | null; input: string };

/** Partes de uma fala (divididas nas marcas de música) com o texto que vai para o TTS; partes sem texto ficam de fora. */
export function guidedTtsParts(text: string, model: string, opts: GuidedTtsOptions = {}): GuidedTtsPart[] {
  return splitGuidedMusicTags(text)
    .filter((p) => p.text)
    .map((p) => ({ text: p.text, music: p.music, input: guidedTtsText(p.text, model, opts) }))
    .filter((p) => p.input);
}

export type GuidedTtsLine = string | ({ text: string } & GuidedTtsOptions);

const asLine = (l: GuidedTtsLine) => (typeof l === "string" ? { text: l } : l);

/** Caracteres cobrados de uma lista de falas (para a estimativa antes de narrar): soma das partes. */
export function guidedTtsCharacters(lines: readonly GuidedTtsLine[], model: string): number {
  return lines.reduce((sum, l) => {
    const { text, ...opts } = asLine(l);
    return sum + guidedTtsParts(text, model, opts).reduce((n, p) => n + p.input.length, 0);
  }, 0);
}

/** Pedidos de TTS (um por parte) que a narração dessas falas faz. */
export function guidedTtsRequests(lines: readonly GuidedTtsLine[], model: string): number {
  return lines.reduce((sum, l) => {
    const { text, ...opts } = asLine(l);
    return sum + guidedTtsParts(text, model, opts).length;
  }, 0);
}
