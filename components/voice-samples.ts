import { plainTextForNarration } from "@/lib/story-text";

// Trechos da própria história para pré-ouvir vozes (tela do admin). Puro: roda no servidor (page) e nos testes.

/** Tamanho-alvo do trecho (caracteres): o suficiente para sentir a voz sem gastar à toa. */
export const SAMPLE_MIN_CHARS = 250;
export const SAMPLE_MAX_CHARS = 350;

const DIALOGUE_RE = /[—–]\s*\S|["“”«»]/;

/** Frases de um parágrafo (mantém a pontuação e o fecho de aspas). */
function sentencesOf(paragraph: string): string[] {
  const found = paragraph.match(/[^.!?…]+[.!?…]+["”»]?\s*|[^.!?…]+$/g);
  return (found ?? [paragraph]).map((s) => s.trim()).filter(Boolean);
}

/** Corta em palavra inteira (frase única maior que o limite). */
function cutAtWord(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trim();
}

/**
 * Até `limit` trechos de ~250–350 caracteres do texto da história, sem marcação (`##`, `---`, `{{asset}}`, itálico/negrito),
 * sem sobreposição, cortados em fim de frase. Os que têm um pouco de diálogo vêm primeiro entre os candidatos; o resultado
 * segue a ordem do texto e se espalha pela história. Texto vazio = lista vazia.
 */
export function pickVoiceSamples(body: string, limit = 8, maxChars = SAMPLE_MAX_CHARS): string[] {
  const paragraphs = plainTextForNarration(body)
    .split(/\n\s*\n/)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  const windows: { text: string; dialogue: boolean }[] = [];
  let i = 0;
  while (i < paragraphs.length) {
    // Título curto ou fala de uma palavra não abre trecho.
    if (paragraphs[i].length < 40) {
      i++;
      continue;
    }
    let text = "";
    let j = i;
    outer: for (; j < paragraphs.length; j++) {
      for (const sentence of sentencesOf(paragraphs[j])) {
        const next = text ? `${text} ${sentence}` : sentence;
        if (next.length > maxChars) {
          if (!text) text = cutAtWord(sentence, maxChars);
          break outer;
        }
        text = next;
        if (text.length >= SAMPLE_MIN_CHARS) break outer;
      }
    }
    if (text) windows.push({ text, dialogue: DIALOGUE_RE.test(text) });
    i = j + 1;
  }
  const preferred = windows.some((w) => w.dialogue) ? windows.filter((w) => w.dialogue) : windows;
  if (preferred.length <= limit) return preferred.map((w) => w.text);
  // Espalha pela história mantendo a ordem do texto.
  const step = preferred.length / limit;
  return Array.from({ length: limit }, (_, k) => preferred[Math.floor(k * step)].text);
}
