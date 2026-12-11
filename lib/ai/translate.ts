import "server-only";
import { chat, parseJsonLoose } from "@/lib/venice/client";
import { languageProfile, type LanguageProfile } from "@/lib/ai/languages";
import { translateFieldsPrompt, translateFieldsSchema, translateParagraphsPrompt, translateParagraphsSchema, type Intensity } from "@/lib/ai/prompts";

// Chamadas de tradução à IA (texto da história em trechos e campos curtos). Sem banco: quem chama grava.

/** Tamanho máximo (caracteres de origem) de um trecho: ~1.500 palavras, cabe folgado no limite de saída do modelo. */
export const TRANSLATE_CHUNK_CHARS = 9_000;

/** O trecho traduzido falhou a contagem de parágrafos (ou veio estranho) nas duas tentativas. Leva o custo já gasto. */
export class TranslationMismatchError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    readonly expected: number,
    readonly got: number,
  ) {
    super(message);
  }
}

/** Item que quebraria a estrutura se virasse parágrafo (título, separador, marcador de mídia). */
const STRUCTURAL = /^(#{1,6}\s|-{3,}$|\*\*\*$|\{\{asset:)/;

/** Valida a resposta: lista com exatamente `expected` textos não vazios que não imitam estrutura. Devolve a lista ou a contagem recebida. */
export function validateTranslatedChunk(raw: unknown, expected: number): { ok: true; paragraphs: string[] } | { ok: false; got: number } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length !== expected) return { ok: false, got: list.length };
  const paragraphs = list.map((p) => (typeof p === "string" ? p.trim() : ""));
  if (paragraphs.some((p) => !p || STRUCTURAL.test(p))) return { ok: false, got: paragraphs.filter((p) => p && !STRUCTURAL.test(p)).length };
  return { ok: true, paragraphs };
}

/**
 * Traduz um trecho (parágrafos de origem → mesmos parágrafos no idioma de destino). Tenta 1 vez a mais se a contagem não
 * bater; persistindo, falha com mensagem clara (`TranslationMismatchError`, com o custo das duas tentativas).
 */
export async function translateParagraphChunk(input: {
  paragraphs: string[];
  from: LanguageProfile;
  to: LanguageProfile;
  intensity: Intensity;
  names: string[];
  chunk: [number, number];
  previousTail?: string;
  model?: string;
  /** Texto narrado em 1ª pessoa: a tradução mantém a 1ª pessoa. */
  firstPerson?: boolean;
  /** Troca da chamada à IA (testes). */
  call?: typeof chat;
}): Promise<{ paragraphs: string[]; costUsd: number; retried: boolean }> {
  const call = input.call ?? chat;
  const n = input.paragraphs.length;
  const maxTokens = Math.min(32_000, Math.ceil(input.paragraphs.reduce((s, p) => s + p.length, 0) / 2) + 3_000);
  let cost = 0;
  let got = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const { content, costUsd } = await call(
      translateParagraphsPrompt({ ...input, retry: attempt ? { expected: n, got } : undefined }),
      { jsonSchema: translateParagraphsSchema, maxTokens, temperature: 0.3, model: input.model, disableThinking: true },
    );
    cost += costUsd;
    let parsed: unknown = null;
    try {
      parsed = parseJsonLoose<{ paragraphs?: unknown }>(content).paragraphs;
    } catch {
      parsed = null;
    }
    const checked = validateTranslatedChunk(parsed, n);
    if (checked.ok) return { paragraphs: checked.paragraphs, costUsd: cost, retried: attempt > 0 };
    got = checked.got;
  }
  throw new TranslationMismatchError(
    `A IA não manteve os mesmos parágrafos na tradução (trecho ${input.chunk[0]} de ${input.chunk[1]}: esperava ${n}, veio ${got}) mesmo depois de tentar de novo. Tente de novo; se persistir, use outro modelo de texto.`,
    cost,
    n,
    got,
  );
}

/** Traduz campos curtos (mesmas chaves); campo vazio fica vazio sem gastar. Todos vazios: sem chamada. */
export async function translateFields(input: {
  fields: Record<string, string>;
  from: LanguageProfile | string;
  to: LanguageProfile | string;
  context: string;
  model?: string;
  /** Título/chamada/sinopse em 1ª pessoa: mantém a 1ª pessoa. */
  firstPerson?: boolean;
  call?: typeof chat;
}): Promise<{ values: Record<string, string>; costUsd: number }> {
  const from = typeof input.from === "string" ? languageProfile(input.from) : input.from;
  const to = typeof input.to === "string" ? languageProfile(input.to) : input.to;
  const filled = Object.fromEntries(Object.entries(input.fields).filter(([, v]) => v && v.trim()));
  const keys = Object.keys(filled);
  const values: Record<string, string> = Object.fromEntries(Object.keys(input.fields).map((k) => [k, ""]));
  if (!keys.length) return { values, costUsd: 0 };
  const { content, costUsd } = await (input.call ?? chat)(translateFieldsPrompt({ fields: filled, from, to, context: input.context, firstPerson: input.firstPerson }), {
    jsonSchema: translateFieldsSchema(keys),
    maxTokens: 2_000 + keys.length * 500,
    temperature: 0.3,
    model: input.model,
    disableThinking: true,
  });
  const parsed = parseJsonLoose<Record<string, unknown>>(content);
  for (const k of keys) {
    const v = parsed[k];
    if (typeof v !== "string" || !v.trim()) throw new Error("A IA não devolveu a tradução de todos os campos. Tente de novo.");
    values[k] = v.trim();
  }
  return { values, costUsd };
}
