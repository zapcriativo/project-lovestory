// Regras puras das telas de idiomas do admin (sem React nem servidor): linhas do painel Idiomas, quem pode ser escolhido
// em cada botão ("Traduzir texto", "Gerar narração em outros idiomas"), seleção e rótulos de custo.

export type LanguageLike = { code: string; name: string; native_name: string; enabled: boolean };
export type TranslationLike = { language: string; text_ready: boolean; narration_path: string | null; outdated: boolean };

export type AdminLanguageRow = {
  code: string;
  name: string;
  nativeName: string;
  original: boolean;
  hasText: boolean;
  hasNarration: boolean;
  outdated: boolean;
};

/**
 * Uma linha por idioma ATIVO (na ordem recebida), com o original marcado. O original tem texto se a história tem texto
 * (`originalHasText`) e narração se há áudio original. Tradução desatualizada só vale com texto pronto.
 */
export function buildLanguageRows(
  languages: readonly LanguageLike[],
  originalCode: string,
  translations: readonly TranslationLike[],
  original: { hasText: boolean; hasNarration: boolean },
): AdminLanguageRow[] {
  const byCode = new Map(translations.map((t) => [t.language, t]));
  const rows = languages
    .filter((l) => l.enabled || l.code === originalCode)
    .map((l): AdminLanguageRow => {
      if (l.code === originalCode) {
        return { code: l.code, name: l.name, nativeName: l.native_name, original: true, hasText: original.hasText, hasNarration: original.hasNarration, outdated: false };
      }
      const t = byCode.get(l.code);
      return {
        code: l.code,
        name: l.name,
        nativeName: l.native_name,
        original: false,
        hasText: Boolean(t?.text_ready),
        hasNarration: Boolean(t?.narration_path),
        outdated: Boolean(t?.text_ready && t.outdated),
      };
    });
  // Idioma original desativado ou ausente da lista: ainda assim aparece (é o idioma do texto).
  if (!rows.some((r) => r.original)) {
    rows.unshift({ code: originalCode, name: originalCode, nativeName: originalCode, original: true, hasText: original.hasText, hasNarration: original.hasNarration, outdated: false });
  }
  return rows;
}

export type PickMode = "text" | "narration";

/** Idiomas que cada botão oferece: texto = todos menos o original; narração = só quem já tem texto traduzido. */
export function pickableLanguages(mode: PickMode, rows: readonly AdminLanguageRow[]): AdminLanguageRow[] {
  return rows.filter((r) => !r.original && (mode === "text" || r.hasText));
}

/** Liga/desliga um código na seleção, sem repetir e mantendo a ordem em que foram marcados. */
export function toggleCode(codes: readonly string[], code: string, on: boolean): string[] {
  const rest = codes.filter((c) => c !== code);
  return on ? [...rest, code] : rest;
}

/** Aviso curto ao lado do idioma na lista de escolha: o que acontece se ele for marcado. */
export function redoHint(mode: PickMode, row: Pick<AdminLanguageRow, "hasText" | "hasNarration">): string | null {
  if (mode === "text" && row.hasText) return "já tem texto: será refeito";
  if (mode === "narration" && row.hasNarration) return "já tem narração: será refeita";
  return null;
}

/** "US$ 0,12" (pt-BR; abaixo de 10 centavos mostra 3 casas). */
export function formatUsd(value: number): string {
  return `US$ ${value.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: value < 0.1 ? 3 : 2 })}`;
}

/** Linha de custo por idioma: "English: ~US$ 0,25 (texto ~US$ 0,05 + narração ~US$ 0,20)". */
export function costLineText(line: { name: string; textUsd: number; narrationUsd: number; totalUsd: number }): string {
  const parts: string[] = [];
  if (line.textUsd > 0) parts.push(`texto ~${formatUsd(line.textUsd)}`);
  if (line.narrationUsd > 0) parts.push(`narração ~${formatUsd(line.narrationUsd)}`);
  const detail = parts.length > 1 ? ` (${parts.join(" + ")})` : "";
  return `${line.name}: ~${formatUsd(line.totalUsd)}${detail}`;
}

/** Selos de idioma das listas: o original primeiro, depois as traduções com texto pronto (códigos curtos em maiúsculas). */
export function languageBadgeCodes(original: string, translated: readonly string[]): string[] {
  return [original, ...translated.filter((c) => c !== original)];
}

export function shortCode(code: string): string {
  return code.split("-")[0].toUpperCase();
}

/** Mensagem de sucesso depois de salvar o texto traduzido. */
export function savedTranslationMessage(r: { words: number; paragraphs: number; sample: string }): string {
  const sampleWords = r.sample.trim() ? r.sample.trim().split(/\s+/).length : 0;
  return `Tradução salva: ${r.words.toLocaleString("pt-BR")} palavras em ${r.paragraphs} ${r.paragraphs === 1 ? "bloco" : "blocos"}; amostra grátis de ${sampleWords.toLocaleString("pt-BR")} palavras.`;
}

/** Idiomas da Configurações: valor de ordem digitado (vazio = deixar o back-end escolher). */
export function parseSortOrder(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isInteger(n) ? n : null;
}

// --- Taxonomia (categoria, série, personagem, tag) ---------------------------------------------------------

export type TaxonomyKind = "category" | "series" | "character" | "tag";
export type TaxonomyField = { key: string; label: string; textarea?: boolean; required?: boolean; hint?: string };

/** Campos editáveis de cada tipo (os mesmos de `TAXONOMY_CONFIG.fields` no back-end). */
export const TAXONOMY_FIELDS: Record<TaxonomyKind, TaxonomyField[]> = {
  category: [
    { key: "name", label: "Nome", required: true },
    { key: "description", label: "Descrição", textarea: true },
    { key: "cover_alt", label: "Texto alternativo da capa" },
  ],
  series: [
    { key: "title", label: "Título", required: true },
    { key: "synopsis", label: "Sinopse", textarea: true },
    { key: "cover_alt", label: "Texto alternativo da capa" },
  ],
  character: [
    { key: "name", label: "Nome (opcional)", hint: "Vazio = usa o nome do original. Só preencha para adaptar o nome ao idioma." },
    { key: "bio", label: "Biografia", textarea: true },
    { key: "avatar_alt", label: "Texto alternativo do avatar" },
  ],
  tag: [{ key: "name", label: "Nome", required: true }],
};

/** Valores de um formulário a partir da linha salva (campo ausente = vazio). */
export function taxonomyValues(kind: TaxonomyKind, row: Record<string, unknown> | undefined | null): Record<string, string> {
  return Object.fromEntries(TAXONOMY_FIELDS[kind].map((f) => [f.key, typeof row?.[f.key] === "string" ? (row[f.key] as string) : ""]));
}

/** A tradução já existe (algum campo obrigatório preenchido; personagem: qualquer campo). */
export function hasTaxonomyTranslation(kind: TaxonomyKind, values: Record<string, string> | undefined): boolean {
  if (!values) return false;
  const required = TAXONOMY_FIELDS[kind].filter((f) => f.required);
  return required.length ? required.every((f) => values[f.key]?.trim()) : Object.values(values).some((v) => v.trim());
}
