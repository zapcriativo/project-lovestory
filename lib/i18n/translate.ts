// Núcleo da tradução: tipos das chaves, interpolação e plural. Puro (sem servidor nem React), igual no client e no server.
import type ptBR from "@/messages/pt-BR";

/** Mensagem com formas de plural (`Intl.PluralRules`). `other` é obrigatória; as demais entram conforme a língua. */
export type PluralMessage = { one: string; other: string; zero?: string; two?: string; few?: string; many?: string };

type Widen<T> = T extends string ? string : T extends { one: string; other: string } ? PluralMessage : { [K in keyof T]: Widen<T[K]> };

/** Formato de todos os dicionários: o do pt-BR é a fonte, os demais são tipados contra ele. */
export type Messages = Widen<typeof ptBR>;

type Leaf = string | PluralMessage;

type Paths<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends Leaf ? `${Prefix}${K}` : Paths<T[K], `${Prefix}${K}.`>;
}[keyof T & string];

/** Todas as chaves (`"nav.discover"`, `"plurals.stories"`…), tipadas a partir do dicionário pt-BR. */
export type MessageKey = Paths<Messages>;

export type MessageParams = Record<string, string | number | null | undefined>;

export type Translator = {
  (key: MessageKey, params?: MessageParams): string;
  readonly locale: string;
};

export function isPluralMessage(value: unknown): value is PluralMessage {
  return typeof value === "object" && value !== null && typeof (value as PluralMessage).other === "string";
}

/** Troca `{nome}` pelos parâmetros. Número vira texto no formato do idioma; parâmetro ausente deixa o `{nome}` visível. */
export function interpolate(template: string, params: MessageParams | undefined, locale: string): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params[name];
    if (value === undefined || value === null) return whole;
    return typeof value === "number" ? formatNumberFor(value, locale) : value;
  });
}

function formatNumberFor(value: number, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, { maximumFractionDigits: 20 }).format(value);
  } catch {
    return String(value);
  }
}

/** Categoria de plural do número no idioma ("one", "other"…); sem suporte a `Intl.PluralRules`, cai em "other". */
export function pluralCategory(count: number, locale: string): Intl.LDMLPluralRule {
  try {
    return new Intl.PluralRules(locale).select(count);
  } catch {
    return "other";
  }
}

function lookup(messages: Messages, key: string): Leaf | undefined {
  let node: unknown = messages;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = (node as Record<string, unknown>)[part];
  }
  if (typeof node === "string" || isPluralMessage(node)) return node;
  return undefined;
}

/**
 * Cria o tradutor de um idioma. `fallback` (o dicionário em inglês ou pt-BR) cobre chave que o dicionário principal
 * não tem; sem ela em lugar nenhum, devolve a própria chave (aparece na tela, para ser notada).
 */
export function createT(messages: Messages, locale: string, fallback?: Messages): Translator {
  const t = (key: MessageKey, params?: MessageParams): string => {
    const found = lookup(messages, key) ?? (fallback ? lookup(fallback, key) : undefined);
    if (found === undefined) return key;
    if (typeof found === "string") return interpolate(found, params, locale);
    const count = typeof params?.count === "number" ? params.count : 0;
    const form = found[pluralCategory(count, locale)] ?? found.other;
    return interpolate(form, params, locale);
  };
  return Object.assign(t, { locale });
}

/** Todas as chaves de um dicionário, em ordem (para testes e ferramentas): plural conta como uma chave. */
export function flattenKeys(messages: unknown, prefix = ""): string[] {
  if (typeof messages === "string" || isPluralMessage(messages)) return [prefix];
  if (typeof messages !== "object" || messages === null) return [];
  return Object.entries(messages).flatMap(([key, value]) => flattenKeys(value, prefix ? `${prefix}.${key}` : key));
}
