// Prazer Guiado: opções que o casal escolhe (puras, sem servidor; a tela e as actions usam as mesmas listas).
// Os ids são gravados no banco (guided_acts.furniture/tags/toys/required_toy, guided_lines.toy): trocar um id exige
// migration de dados. Rótulos em pt-BR (o recurso é só pt-BR no lançamento).

export type GuidedOption<T extends string = string> = { id: T; label: string; hint?: string };

/** Tipo de casal. Por enquanto só homem e mulher (as falas e as imagens assumem "ele" e "ela"). */
export const GUIDED_COUPLES = [{ id: "hetero", label: "Ele e ela" }] as const satisfies readonly GuidedOption[];
export type GuidedCouple = (typeof GUIDED_COUPLES)[number]["id"];

/** Móveis do ambiente. Ato sem móvel cadastrado vale em qualquer lugar. */
export const GUIDED_FURNITURE = [
  { id: "cama", label: "Cama" },
  { id: "sofa", label: "Sofá" },
  { id: "cadeira", label: "Cadeira" },
  { id: "mesa", label: "Mesa" },
  { id: "chao", label: "Chão (tapete)" },
  { id: "chuveiro", label: "Chuveiro" },
] as const satisfies readonly GuidedOption[];
export type GuidedFurniture = (typeof GUIDED_FURNITURE)[number]["id"];

/** O que o casal NÃO quer: atos com essas marcas ficam de fora. */
export const GUIDED_RESTRICTIONS = [
  { id: "oral_nela", label: "Oral nela" },
  { id: "oral_nele", label: "Oral nele" },
  { id: "69", label: "69" },
  { id: "anal", label: "Anal" },
  { id: "de_quatro", label: "De quatro" },
  { id: "ela_por_cima", label: "Ela por cima" },
  { id: "em_pe", label: "Posições em pé" },
] as const satisfies readonly GuidedOption[];
export type GuidedRestriction = (typeof GUIDED_RESTRICTIONS)[number]["id"];

/** Brinquedos que o casal tem à mão. A narradora fala deles nos atos compatíveis. */
export const GUIDED_TOYS = [
  { id: "vibrador", label: "Vibrador" },
  { id: "sugador", label: "Sugador de clitóris" },
  { id: "vibrador_casal", label: "Vibrador de casal" },
  { id: "anel_peniano", label: "Anel peniano" },
] as const satisfies readonly GuidedOption[];
export type GuidedToy = (typeof GUIDED_TOYS)[number]["id"];

/** Nível das falas: 1 sensual (sem baixo calão), 2 explícito. */
export const GUIDED_LEVELS = [
  { id: 1, label: "Nível 1 — sensual", hint: "Sugestivo e elegante, sem palavrão nem termo cru." },
  { id: 2, label: "Nível 2 — explícito", hint: "Direto e sem rodeios, com palavrão moderado." },
] as const;
export type GuidedLevel = 1 | 2;

/** Duração da sessão, em minutos. */
export const GUIDED_DURATIONS = [15, 30, 45] as const;
export type GuidedMinutes = (typeof GUIDED_DURATIONS)[number];

/** Fases e tipos de fala (iguais aos checks do banco). */
export const GUIDED_PHASES = ["aquecimento", "ato"] as const;
export type GuidedPhase = (typeof GUIDED_PHASES)[number];
export const GUIDED_CATEGORIES = ["aquecimento", "oral", "posicao", "anal"] as const;
export type GuidedCategory = (typeof GUIDED_CATEGORIES)[number];
export const GUIDED_LINE_KINDS = ["intro", "instrucao", "incentivo", "brinquedo", "transicao", "final"] as const;
export type GuidedLineKind = (typeof GUIDED_LINE_KINDS)[number];
/** Falas do banco geral (sem ato). */
export const GUIDED_POOL_KINDS = ["intro", "brinquedo", "transicao", "final"] as const satisfies readonly GuidedLineKind[];
/** Falas de cada ato. */
export const GUIDED_ACT_KINDS = ["instrucao", "incentivo"] as const satisfies readonly GuidedLineKind[];

export const GUIDED_LINE_KIND_LABELS: Record<GuidedLineKind, string> = {
  intro: "Introdução",
  instrucao: "Instrução",
  incentivo: "Incentivo",
  brinquedo: "Brinquedo",
  transicao: "Transição",
  final: "Final",
};

/**
 * Quantas falas a IA gera por vez (decisão do plano): por ato e nível, 3 instruções + 6 incentivos; no banco geral, por
 * nível, 8 introduções, 3 transições, 3 finais e 2 falas por brinquedo.
 */
export const GUIDED_LINE_COUNTS = {
  act: { instrucao: 3, incentivo: 6 },
  pool: { intro: 8, transicao: 3, final: 3, brinquedo: 2 },
} as const;

/** Música da sessão: aleatória entre as publicadas, nenhuma, ou uma escolhida (uuid). */
export type GuidedMusicChoice = "random" | "none" | (string & {});

const ids = (list: readonly { id: string }[]): string[] => list.map((o) => o.id);
export const FURNITURE_IDS: readonly string[] = ids(GUIDED_FURNITURE);
export const RESTRICTION_IDS: readonly string[] = ids(GUIDED_RESTRICTIONS);
export const TOY_IDS: readonly string[] = ids(GUIDED_TOYS);

export const isFurniture = (v: unknown): v is GuidedFurniture => typeof v === "string" && FURNITURE_IDS.includes(v);
export const isRestriction = (v: unknown): v is GuidedRestriction => typeof v === "string" && RESTRICTION_IDS.includes(v);
export const isToy = (v: unknown): v is GuidedToy => typeof v === "string" && TOY_IDS.includes(v);

const labelOf = (list: readonly GuidedOption[], id: string) => list.find((o) => o.id === id)?.label ?? id;
export const furnitureLabel = (id: string) => labelOf(GUIDED_FURNITURE, id);
export const restrictionLabel = (id: string) => labelOf(GUIDED_RESTRICTIONS, id);
export const toyLabel = (id: string) => labelOf(GUIDED_TOYS, id);

/** Escolhas do casal ao iniciar (já validadas por zod em lib/actions/guided.ts). */
export type GuidedOptions = {
  couple: GuidedCouple;
  /** Móveis disponíveis. Vazio = qualquer lugar. */
  furniture: GuidedFurniture[];
  /** O que NÃO querem. */
  exclude: GuidedRestriction[];
  toys: GuidedToy[];
  level: GuidedLevel;
  minutes: GuidedMinutes;
  /** Narradora escolhida (vazio = a padrão). */
  narratorId?: string | null;
  music: GuidedMusicChoice;
};

export const DEFAULT_GUIDED_OPTIONS: GuidedOptions = {
  couple: "hetero",
  furniture: ["cama"],
  /** Anal é opt-in: vem excluído e a leitora desmarca para aceitar. */
  exclude: ["anal"],
  toys: [],
  level: 1,
  minutes: 15,
  narratorId: null,
  music: "random",
};
