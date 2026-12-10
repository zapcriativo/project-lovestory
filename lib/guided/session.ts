// Prazer Guiado: montagem da sessão (pura e determinística dado `rand`; testada em tests/guided-session.test.ts).
//
// Ordem: 1 introdução (do nível; sem ela, nenhuma) → todos os passos de aquecimento elegíveis, em ordem → atos sorteados (oral → posições → anal),
// sem repetir, até a duração → final. Antes de cada ato vai uma fala de transição (se houver). Dentro de cada segmento:
// a instrução no começo (0 s, ou logo depois da transição), incentivos a cada 35–60 s sem repetir o anterior, e uma
// fala de brinquedo quando o casal tem um brinquedo que combina com o ato. O resto do tempo é só música.
//
// O catálogo que chega aqui já passou pelo RLS (lib/actions/guided.ts lê com o papel da pessoa): sem Premium, só vêm as
// introduções. Quem decide o acesso é o banco; esta função só monta o roteiro.

import type { GuidedLevel, GuidedLineKind, GuidedOptions, GuidedPhase } from "@/lib/guided/options";

export type CatalogAct = {
  id: string;
  slug: string;
  name: string;
  phase: GuidedPhase;
  category: string;
  furniture: readonly string[];
  tags: readonly string[];
  toys: readonly string[];
  requiredToy: string | null;
  minSeconds: number;
  maxSeconds: number;
  imagePath: string | null;
  position: number;
};

export type CatalogLine = {
  id: string;
  actId: string | null;
  kind: GuidedLineKind;
  level: GuidedLevel;
  toy: string | null;
  text: string;
  /** Só falas COM áudio entram no plano. */
  audioPath: string | null;
  audioSeconds: number | null;
  position: number;
};

export type CatalogMusic = { id: string; title: string; audioPath: string | null };

export type GuidedCatalog = { acts: readonly CatalogAct[]; lines: readonly CatalogLine[]; music: readonly CatalogMusic[] };

export type GuidedCue = {
  /** Segundo, desde o início do segmento, em que a fala começa. */
  at: number;
  lineId: string;
  kind: GuidedLineKind;
  /** Caminho em guided-media/ (a action troca por URL assinada). */
  audioPath: string;
  seconds: number;
  text: string;
};

export type GuidedSegmentKind = "intro" | "aquecimento" | "ato" | "final";

export type GuidedSegment = {
  kind: GuidedSegmentKind;
  actId: string | null;
  name: string;
  /** Ilustração (caminho em guided-media/); null na introdução e no final (a tela mostra a narradora). */
  imagePath: string | null;
  /** Duração do segmento (s). O player avança sozinho ao fim; "Pular" vai para o próximo. */
  seconds: number;
  cues: GuidedCue[];
};

export type GuidedPlan = {
  level: GuidedLevel;
  /** Soma dos segmentos (s). Pode ficar abaixo do pedido se houver poucos atos prontos. */
  totalSeconds: number;
  targetSeconds: number;
  segments: GuidedSegment[];
  music: CatalogMusic | null;
};

/** Ritmo das falas (s). */
export const GUIDED_TIMING = {
  /** Intervalo entre o começo de duas falas dentro do segmento. */
  cueGapMin: 35,
  cueGapMax: 60,
  /** Silêncio mínimo depois de uma fala antes da próxima. */
  afterLine: 4,
  /** Folga no fim do segmento sem fala nova. */
  tailQuiet: 8,
  /** Pausa entre a transição e a instrução. */
  afterTransition: 1,
  /** Introdução e final: fala + respiro. */
  introPad: 3,
  finalPad: 15,
  /** Aquecimento: no máximo esta fração da duração pedida (os passos encolhem proporcionalmente). */
  warmupShare: 0.3,
  warmupMinStep: 25,
  /** Menor pedaço de ato que ainda vale a pena (s). */
  minActSeconds: 60,
} as const;

/** Ordem dos grupos de atos. */
const CATEGORY_ORDER = ["oral", "posicao", "anal"];

const randInt = (rand: () => number, min: number, max: number) => min + Math.floor(rand() * (max - min + 1));

function shuffle<T>(list: readonly T[], rand: () => number): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const hasAudio = (l: CatalogLine) => Boolean(l.audioPath) && Number(l.audioSeconds) > 0;
const lineSeconds = (l: CatalogLine) => Math.max(0.5, Number(l.audioSeconds) || 0);

/**
 * Sorteia falas de uma lista sem repetir a anterior: percorre uma ordem embaralhada e, quando acaba, embaralha de novo
 * (com a primeira diferente da última usada).
 */
export function linePicker(lines: readonly CatalogLine[], rand: () => number) {
  let queue: CatalogLine[] = [];
  let last: CatalogLine | null = null;
  return (): CatalogLine | null => {
    if (!lines.length) return null;
    if (!queue.length) {
      queue = shuffle(lines, rand);
      if (queue.length > 1 && last && queue[0].id === last.id) queue.push(queue.shift()!);
    }
    last = queue.shift()!;
    return last;
  };
}

function cueOf(line: CatalogLine, at: number): GuidedCue {
  return { at: Math.round(at * 10) / 10, lineId: line.id, kind: line.kind, audioPath: line.audioPath!, seconds: lineSeconds(line), text: line.text };
}

/** O ato entra? Móvel compatível, nenhuma restrição excluída, brinquedo exigido escolhido. */
export function actFits(act: Pick<CatalogAct, "furniture" | "tags" | "requiredToy">, options: Pick<GuidedOptions, "furniture" | "exclude" | "toys">): boolean {
  const furnitureOk = !act.furniture.length || !options.furniture.length || act.furniture.some((f) => (options.furniture as readonly string[]).includes(f));
  const tagsOk = !act.tags.some((t) => (options.exclude as readonly string[]).includes(t));
  const toyOk = !act.requiredToy || (options.toys as readonly string[]).includes(act.requiredToy);
  return furnitureOk && tagsOk && toyOk;
}

/**
 * Preenche um segmento com falas: a primeira (instrução) em `start`, depois incentivos a cada 35–60 s e, se houver,
 * UMA fala de brinquedo no lugar do segundo incentivo. Nada começa depois de `seconds - tailQuiet`.
 */
function fillCues(o: {
  seconds: number;
  start: number;
  first: CatalogLine | null;
  nextIncentive: () => CatalogLine | null;
  toyLine: CatalogLine | null;
  rand: () => number;
}): GuidedCue[] {
  const cues: GuidedCue[] = [];
  let at = o.start;
  let prevEnd = o.start;
  if (o.first) {
    cues.push(cueOf(o.first, at));
    prevEnd = at + lineSeconds(o.first);
  }
  let toyPending = o.toyLine;
  let slot = 0;
  for (;;) {
    at = Math.max(at + randInt(o.rand, GUIDED_TIMING.cueGapMin, GUIDED_TIMING.cueGapMax), prevEnd + GUIDED_TIMING.afterLine);
    const line = slot === 1 && toyPending ? toyPending : o.nextIncentive();
    if (!line) break;
    if (at + lineSeconds(line) > o.seconds - GUIDED_TIMING.tailQuiet) break;
    if (line === toyPending) toyPending = null;
    cues.push(cueOf(line, at));
    prevEnd = at + lineSeconds(line);
    slot++;
  }
  return cues;
}

/** Linhas com áudio do nível, agrupadas por ato/kind. */
function indexLines(lines: readonly CatalogLine[], level: GuidedLevel) {
  const ready = lines.filter(hasAudio);
  const byPosition = (a: CatalogLine, b: CatalogLine) => a.position - b.position || a.id.localeCompare(b.id);
  const forAct = (actId: string, kind: GuidedLineKind) => ready.filter((l) => l.actId === actId && l.kind === kind && l.level === level).sort(byPosition);
  const pool = (kind: GuidedLineKind) => ready.filter((l) => !l.actId && l.kind === kind && l.level === level).sort(byPosition);
  return { forAct, pool };
}

/**
 * Monta o roteiro. `introOnly`: só a introdução (conta sem Premium). `rand` em [0, 1): passe um gerador com semente nos
 * testes. Sem nenhuma fala pronta, devolve `segments: []`.
 */
export function buildGuidedPlan(catalog: GuidedCatalog, options: GuidedOptions, rand: () => number = Math.random, { introOnly = false }: { introOnly?: boolean } = {}): GuidedPlan {
  const level = options.level;
  const target = options.minutes * 60;
  const { forAct, pool } = indexLines(catalog.lines, level);
  const segments: GuidedSegment[] = [];

  // Música: a escolhida (se pronta), uma aleatória ou nenhuma.
  const readyMusic = catalog.music.filter((m) => m.audioPath);
  const music =
    options.music === "none" || introOnly
      ? null
      : options.music === "random"
        ? (readyMusic.length ? readyMusic[Math.floor(rand() * readyMusic.length)] : null)
        : (readyMusic.find((m) => m.id === options.music) ?? (readyMusic.length ? readyMusic[Math.floor(rand() * readyMusic.length)] : null));

  // 1) Introdução, só do nível escolhido: sem nenhuma, a sessão segue sem introdução (o nível 1 nunca ouve a do 2).
  const intros = pool("intro");
  const intro = intros.length ? intros[Math.floor(rand() * intros.length)] : null;
  if (intro) {
    segments.push({
      kind: "intro",
      actId: null,
      name: "Introdução",
      imagePath: null,
      seconds: Math.ceil(lineSeconds(intro) + GUIDED_TIMING.introPad),
      cues: [cueOf(intro, 0)],
    });
  }
  if (introOnly) return finish(segments, level, target, null);

  const finals = pool("final");
  const finalLine = finals.length ? finals[Math.floor(rand() * finals.length)] : null;
  const finalSeconds = finalLine ? Math.ceil(lineSeconds(finalLine) + GUIDED_TIMING.finalPad) : 0;
  const nextTransition = linePicker(pool("transicao"), rand);
  const toyLinesByToy = new Map<string, ReturnType<typeof linePicker>>();
  const toyPicker = (toy: string) => {
    if (!toyLinesByToy.has(toy)) toyLinesByToy.set(toy, linePicker(pool("brinquedo").filter((l) => l.toy === toy), rand));
    return toyLinesByToy.get(toy)!;
  };
  const toyLineFor = (act: CatalogAct): CatalogLine | null => {
    const toys = act.toys.filter((t) => (options.toys as readonly string[]).includes(t));
    for (const toy of shuffle(toys, rand)) {
      const line = toyPicker(toy)();
      if (line) return line;
    }
    return null;
  };

  const ready = (act: CatalogAct) => Boolean(act.imagePath) && forAct(act.id, "instrucao").length > 0;
  const fixed = segments.reduce((s, x) => s + x.seconds, 0) + finalSeconds;

  // 2) Aquecimento: todos os passos prontos, em ordem; no máximo warmupShare do tempo.
  const warmups = catalog.acts
    .filter((a) => a.phase === "aquecimento" && actFits(a, options) && ready(a))
    .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
  const warmupWanted = warmups.map((a) => randInt(rand, a.minSeconds, Math.max(a.minSeconds, a.maxSeconds)));
  const warmupTotal = warmupWanted.reduce((s, x) => s + x, 0);
  const warmupCap = Math.max(0, Math.round(target * GUIDED_TIMING.warmupShare));
  const scale = warmupTotal > warmupCap && warmupTotal > 0 ? warmupCap / warmupTotal : 1;
  warmups.forEach((act, i) => {
    const instruction = forAct(act.id, "instrucao");
    const first = instruction[Math.floor(rand() * instruction.length)];
    const seconds = Math.max(GUIDED_TIMING.warmupMinStep, Math.ceil(lineSeconds(first) + GUIDED_TIMING.afterLine), Math.round(warmupWanted[i] * scale));
    segments.push({
      kind: "aquecimento",
      actId: act.id,
      name: act.name,
      imagePath: act.imagePath,
      seconds,
      cues: fillCues({ seconds, start: 0, first, nextIncentive: linePicker(forAct(act.id, "incentivo"), rand), toyLine: null, rand }),
    });
  });

  // 3) Atos. Primeiro ESCOLHE entre os grupos (pelo menos 1 oral e 1 posição quando há elegíveis e o tempo dá; anal,
  // se não excluído, logo depois; o resto embaralhado) e só depois ORDENA oral → posições → anal. Escolher já na ordem
  // dos grupos fazia sessões curtas terem só orais.
  const eligible = catalog.acts.filter((a) => a.phase === "ato" && actFits(a, options) && ready(a) && forAct(a.id, "incentivo").length > 0);
  const groupRank = (c: string) => {
    const i = CATEGORY_ORDER.indexOf(c);
    return i < 0 ? CATEGORY_ORDER.length : i;
  };
  const shuffled = shuffle(eligible, rand);
  const priority: CatalogAct[] = [];
  for (const group of CATEGORY_ORDER) {
    const first = shuffled.find((a) => a.category === group);
    if (first) priority.push(first);
  }
  const pickOrder = [...priority, ...shuffled.filter((a) => !priority.includes(a))];
  const hasWarmup = segments.some((s) => s.kind === "aquecimento");
  const transitions = pool("transicao");
  // Reserva para a transição de cada ato (a mais longa), para o total nunca passar do pedido.
  const leadReserve = transitions.length ? Math.ceil(Math.max(...transitions.map(lineSeconds)) + GUIDED_TIMING.afterTransition) : 0;
  let remaining = target - fixed - segments.filter((s) => s.kind === "aquecimento").reduce((s, x) => s + x.seconds, 0);
  const picked: { act: CatalogAct; body: number }[] = [];
  for (const act of pickOrder) {
    const lead = hasWarmup || picked.length > 0 ? leadReserve : 0;
    if (remaining - lead < GUIDED_TIMING.minActSeconds) break;
    const body = Math.min(randInt(rand, act.minSeconds, Math.max(act.minSeconds, act.maxSeconds)), remaining - lead);
    picked.push({ act, body });
    remaining -= body + lead;
  }
  // Poucos atos para a duração: estica cada um até o máximo dele (mais incentivos, mais música).
  for (const c of picked) {
    if (remaining <= 0) break;
    const add = Math.min(Math.max(0, c.act.maxSeconds - c.body), remaining);
    c.body += add;
    remaining -= add;
  }
  // Ordem final (estável dentro do grupo); a transição vai antes de cada ato que tem algo antes dele.
  const ordered = picked.map((p, i) => ({ ...p, i })).sort((a, b) => groupRank(a.act.category) - groupRank(b.act.category) || a.i - b.i);
  ordered.forEach(({ act, body }, idx) => {
    const transition = hasWarmup || idx > 0 ? nextTransition() : null;
    const lead = transition ? Math.ceil(lineSeconds(transition) + GUIDED_TIMING.afterTransition) : 0;
    const seconds = body + lead;
    const instruction = forAct(act.id, "instrucao");
    const first = instruction[Math.floor(rand() * instruction.length)];
    const cues: GuidedCue[] = [];
    let start = 0;
    if (transition) {
      cues.push(cueOf(transition, 0));
      start = lineSeconds(transition) + GUIDED_TIMING.afterTransition;
    }
    cues.push(...fillCues({ seconds, start, first, nextIncentive: linePicker(forAct(act.id, "incentivo"), rand), toyLine: toyLineFor(act), rand }));
    segments.push({ kind: "ato", actId: act.id, name: act.name, imagePath: act.imagePath, seconds, cues });
  });

  // 4) Final.
  if (finalLine) {
    segments.push({ kind: "final", actId: null, name: "Final", imagePath: null, seconds: finalSeconds, cues: [cueOf(finalLine, 0)] });
  }
  return finish(segments, level, target, music);
}

function finish(segments: GuidedSegment[], level: GuidedLevel, target: number, music: CatalogMusic | null): GuidedPlan {
  return { level, totalSeconds: segments.reduce((s, x) => s + x.seconds, 0), targetSeconds: target, segments, music };
}

/** Todos os caminhos de arquivo do plano (para assinar de uma vez). */
export function planMediaPaths(plan: GuidedPlan): string[] {
  const paths = new Set<string>();
  for (const s of plan.segments) {
    if (s.imagePath) paths.add(s.imagePath);
    for (const c of s.cues) paths.add(c.audioPath);
  }
  if (plan.music?.audioPath) paths.add(plan.music.audioPath);
  return [...paths];
}

/** Gerador pseudoaleatório com semente (mulberry32), para testes e para repetir uma sessão. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Kinds com que contamos ao saber se um ato está pronto (para o admin). */
export function actReadiness(act: Pick<CatalogAct, "id" | "imagePath" | "phase">, lines: readonly CatalogLine[], level: GuidedLevel) {
  const mine = lines.filter((l) => l.actId === act.id && l.level === level);
  const instructions = mine.filter((l) => l.kind === "instrucao");
  const incentives = mine.filter((l) => l.kind === "incentivo");
  return {
    instructions: instructions.length,
    incentives: incentives.length,
    withAudio: mine.filter(hasAudio).length,
    total: mine.length,
    /** Entra na sessão (com imagem, instrução e, nos atos, incentivo com áudio). Publicação é à parte. */
    ready: Boolean(act.imagePath) && instructions.some(hasAudio) && (act.phase === "aquecimento" || incentives.some(hasAudio)),
  };
}
