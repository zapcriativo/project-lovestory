// Estilo da CAPA das histórias (decisão do PO, dez/2026). Módulo PURO (sem banco, sem Venice), testável.
//
//  - "romantic": o comportamento de sempre (conceito/cena da história: objeto, lugar, detalhe, silhueta...).
//  - "sensual": capa SENSUAL e SUGESTIVA para atrair público (casal adulto 21+ semi-nu de forma elegante: camisa aberta,
//    torso masculino, vestido caído no ombro, lençol, lingerie sutil), NUNCA explícita: sem nudez frontal, sem genitais nem
//    mamilos visíveis, sem ato sexual, sem fluidos (cobertura por tecido, mãos, cabelo, sombra e ângulo).
//  - "auto" (só no formulário/ação): o servidor decide por história, de forma determinística (hash do id), com ~35% das
//    histórias de intensidade média/intensa em "sensual"; a leve nunca cai em "sensual" sozinha.
//
// O valor concreto ("sensual" | "romantic") é gravado em `stories.cover_style` (nulo = história antiga = "romantic").

export const COVER_STYLES = ["sensual", "romantic"] as const;
export type CoverStyle = (typeof COVER_STYLES)[number];

/** Escolha do admin (formulário "Gerar com IA" e "Refazer capa"): `auto` deixa o servidor decidir. */
export const COVER_STYLE_CHOICES = ["auto", ...COVER_STYLES] as const;
export type CoverStyleChoice = (typeof COVER_STYLE_CHOICES)[number];

export const DEFAULT_COVER_STYLE_CHOICE: CoverStyleChoice = "auto";

/** Rótulos pt-BR para o admin (o Front pode usar direto). */
export const COVER_STYLE_LABELS_PT: Record<CoverStyleChoice, string> = {
  auto: "Automático",
  sensual: "Sensual",
  romantic: "Romântica (cena)",
};

/** Fração das histórias de intensidade média/intensa que o modo `auto` torna sensuais. */
export const SENSUAL_COVER_SHARE = 0.35;

export const isCoverStyle = (v: unknown): v is CoverStyle => typeof v === "string" && (COVER_STYLES as readonly string[]).includes(v);
export const isCoverStyleChoice = (v: unknown): v is CoverStyleChoice => typeof v === "string" && (COVER_STYLE_CHOICES as readonly string[]).includes(v);

/** Valor gravado/lido do banco: desconhecido ou nulo = "romantic" (capa de sempre). */
export function normalizeCoverStyle(v: unknown): CoverStyle {
  return v === "sensual" ? "sensual" : "romantic";
}

/** FNV-1a de 32 bits (o mesmo estilo do sorteio de `coverKindFor`). */
function hash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * Estilo da capa no modo automático: determinístico por `seed` (id da história), ~35% "sensual" em média/intensa,
 * nunca "sensual" em leve.
 */
export function autoCoverStyle(seed: string, intensity?: string | null): CoverStyle {
  if (intensity === "leve") return "romantic";
  return hash(`cover-style|${seed}`) % 100 < Math.round(SENSUAL_COVER_SHARE * 100) ? "sensual" : "romantic";
}

/**
 * Resolve a escolha em um estilo concreto. Escolha explícita (`sensual`/`romantic`) SEMPRE prevalece (inclusive "sensual"
 * numa leve; aí a capa é mais contida, ver `coverSensualDirection`); `auto` (ou ausente/inválida) usa `autoCoverStyle`.
 */
export function resolveCoverStyle(choice: unknown, seed: string, intensity?: string | null): CoverStyle {
  if (choice === "sensual" || choice === "romantic") return choice;
  return autoCoverStyle(seed, intensity);
}

/**
 * Conceito de capa quando a bíblia não trouxe um (bíblias antigas) ou quando o admin troca o estilo ao refazer a capa
 * (o conceito guardado foi escrito para o outro estilo e não serve). Inglês, vai ao prompt de imagem; sem termo explícito.
 *  - sensual: o casal (ou o trio, no ménage) no lugar da história;
 *  - romantic: o tipo de composição sorteado (`hint`), no lugar da história.
 */
export function fallbackCoverConcept(style: CoverStyle, o: { setting?: string | null; romanticHint: string; menage?: boolean }): string {
  const place = (o.setting ?? "").trim() || "the story's city";
  if (style === "sensual") {
    return `${o.menage ? "The three lead characters" : "The two lead characters"} close together in an intimate, sensual moment in ${place}, relaxed and unhurried, the place and its light clearly visible around them`;
  }
  return `${o.romanticHint}, in ${place}`;
}
