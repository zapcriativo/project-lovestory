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
  { id: "exibicao", label: "Exibição (um se mostra, o outro olha)" },
  { id: "masturbacao_mutua", label: "Masturbação mútua" },
  { id: "oral_nela", label: "Oral nela" },
  { id: "oral_nele", label: "Oral nele" },
  { id: "69", label: "69" },
  // "Anal" exclui TODO ato anal (nela e nele); "Anal nele" exclui só os atos em que ela estimula o ânus dele (esses atos
  // levam as duas marcas, `anal` e `anal_ele`).
  { id: "anal", label: "Anal" },
  { id: "anal_ele", label: "Anal nele (dedo, próstata)" },
  { id: "de_quatro", label: "De quatro" },
  { id: "ela_por_cima", label: "Ela por cima" },
  { id: "em_pe", label: "Posições em pé" },
  // Finais: "os dois gozam juntos" não tem restrição (é o que sobra quando os outros dois são recusados).
  { id: "gozar_na_boca", label: "Gozar na boca" },
  { id: "gozar_nos_peitos", label: "Gozar nos peitos" },
] as const satisfies readonly GuidedOption[];
export type GuidedRestriction = (typeof GUIDED_RESTRICTIONS)[number]["id"];

/** Brinquedos que o casal tem à mão. A narradora fala deles nos atos compatíveis. */
export const GUIDED_TOYS = [
  { id: "vibrador", label: "Vibrador" },
  { id: "sugador", label: "Sugador de clitóris" },
  { id: "vibrador_casal", label: "Vibrador de casal" },
  { id: "anel_peniano", label: "Anel peniano" },
  // Chicote/palmada em dois sentidos: o banco de falas de brinquedo é por id, então cada sentido é um brinquedo.
  { id: "chicote_ele_nela", label: "Chicote / palmada: ele nela" },
  { id: "chicote_ela_nele", label: "Chicote / palmada: ela nele" },
] as const satisfies readonly GuidedOption[];
export type GuidedToy = (typeof GUIDED_TOYS)[number]["id"];

/** Nível das falas: 1 sensual (sem baixo calão), 2 explícito. */
export const GUIDED_LEVELS = [
  { id: 1, label: "Nível 1 — sensual", hint: "Sugestivo e elegante, sem palavrão nem termo cru." },
  { id: 2, label: "Nível 2 — explícito", hint: "Intenso: linguagem crua e suja, com palavrão e nome vulgar das partes." },
] as const;
export type GuidedLevel = 1 | 2;

/** Duração da sessão, em minutos. */
export const GUIDED_DURATIONS = [15, 30, 45] as const;
export type GuidedMinutes = (typeof GUIDED_DURATIONS)[number];

/** Fases e tipos de fala (iguais aos checks do banco). */
export const GUIDED_PHASES = ["aquecimento", "ato", "final"] as const;
export type GuidedPhase = (typeof GUIDED_PHASES)[number];
/** `final` é fase e categoria ao mesmo tempo: o último segmento da sessão é sempre um ato final (sorteado entre os publicados). */
export const GUIDED_CATEGORIES = ["aquecimento", "exibicao", "masturbacao", "oral", "posicao", "anal", "final"] as const;
export type GuidedCategory = (typeof GUIDED_CATEGORIES)[number];
export const GUIDED_LINE_KINDS = ["intro", "instrucao", "incentivo", "brinquedo", "transicao", "final", "continuar", "pular"] as const;
export type GuidedLineKind = (typeof GUIDED_LINE_KINDS)[number];
/**
 * Falas do banco geral (sem ato). O tipo `final` NÃO está aqui de propósito: o final agora é um ato (fase `final`, com falas
 * `instrucao`/`incentivo` por ato). Falas gerais `final` antigas continuam no banco (e em GUIDED_LINE_KINDS), mas o plano
 * não as usa e o admin não as lista. `continuar` = preenchimento curto e genérico que a narradora solta entre as falas do
 * ato ("Continuem…", "Não parem [breath]"); `pular` = o que ela diz quando a pessoa aperta "Vamos para o próximo".
 */
export const GUIDED_POOL_KINDS = ["intro", "brinquedo", "transicao", "continuar", "pular"] as const satisfies readonly GuidedLineKind[];
export type GuidedPoolKind = (typeof GUIDED_POOL_KINDS)[number];
/** Falas de cada ato. */
export const GUIDED_ACT_KINDS = ["instrucao", "incentivo"] as const satisfies readonly GuidedLineKind[];

export const GUIDED_LINE_KIND_LABELS: Record<GuidedLineKind, string> = {
  intro: "Introdução",
  instrucao: "Instrução",
  incentivo: "Incentivo",
  brinquedo: "Brinquedo",
  transicao: "Transição",
  final: "Final (antigo, não usado)",
  continuar: "Continuar (preenchimento)",
  pular: "Pular para o próximo",
};

/** Como a fala é entregue no TTS xAI: `soft` (padrão) embrulha em <soft>, `auto` decide pelo tipo (ver lib/guided/speech-text.ts), `plain` não embrulha. */
export const GUIDED_DELIVERIES = ["soft", "auto", "plain"] as const;
export type GuidedDelivery = (typeof GUIDED_DELIVERIES)[number];

/** Versão do estilo de texto das falas geradas: 1 = antes de dez/2026 (robótico), 2 = conversa natural, narradora presente. */
export const GUIDED_STYLE_VERSION = 2;

export type GuidedTag = {
  tag: string;
  label: string;
  hint: string;
  group: "som" | "pausa" | "musica";
  /** O que o botão "Inserir marca" e o "copiar" colocam no texto, quando é um exemplo editável (ex.: `[pauseXs]` → `[pause3s]`). */
  insert?: string;
};

/** Texto que entra na fala ao inserir/copiar a marca. */
export const tagInsertText = (t: GuidedTag): string => t.insert ?? t.tag;

/**
 * Marcas aceitas no texto de uma fala (a legenda do editor do admin). Sons e pausas vão para o TTS xAI; as de música NÃO
 * vão para a voz: dividem a fala em partes, e o player liga/pausa a faixa no ponto da marca. O silêncio `[pauseXs]` também
 * não vai para a voz: divide a fala e o player espera X segundos (sem áudio gerado).
 */
export const GUIDED_TAGS = [
  { tag: "[breath]", label: "Respiração", hint: "Respiro audível, como quem se emociona vendo.", group: "som" },
  { tag: "[sigh]", label: "Suspiro", hint: "Suspiro de prazer ou de alívio.", group: "som" },
  { tag: "[moan]", label: "Gemido", hint: "Gemido baixinho e curto.", group: "som" },
  { tag: "[moan_loud]", label: "Gemido alto", hint: "Gemido de prazer forte, em voz alta. Só no nível 2 e com parcimônia.", group: "som" },
  { tag: "[moan_whisper]", label: "Gemido sussurrado", hint: "Gemido de prazer sussurrado, bem íntimo.", group: "som" },
  { tag: "[pause]", label: "Pausa", hint: "Pausa curta (cerca de 1 s) antes de seguir.", group: "pausa" },
  {
    tag: "[pauseXs]",
    insert: "[pause3s]",
    label: "Silêncio",
    hint: "Silêncio de X segundos (1 a 60), sem custo de áudio; troque o X (ex.: [pause8s] ou [pause2.5s]). A fala é cortada aqui.",
    group: "pausa",
  },
  { tag: "[playmusic]", label: "Ligar a música", hint: "A fala é cortada aqui e a música começa (ou retoma de onde parou).", group: "musica" },
  { tag: "[pausemusic]", label: "Pausar a música", hint: "A fala é cortada aqui e a música pausa com fade.", group: "musica" },
] as const satisfies readonly GuidedTag[];

/**
 * Quantas falas a IA gera por vez (decisão do plano): por ato e nível, 3 instruções + 6 incentivos; no banco geral, por
 * nível, 8 introduções, 3 transições, 2 falas por brinquedo, 12 de preenchimento (`continuar`) e 6 de pular (`pular`).
 */
export const GUIDED_LINE_COUNTS = {
  act: { instrucao: 3, incentivo: 6 },
  pool: { intro: 8, transicao: 3, brinquedo: 2, continuar: 12, pular: 6 },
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
  /** Anal é opt-in: vem excluído (nela e nele, separados) e a leitora desmarca para aceitar. */
  exclude: ["anal", "anal_ele"],
  toys: [],
  level: 1,
  minutes: 15,
  narratorId: null,
  music: "random",
};
