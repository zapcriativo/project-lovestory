// Prazer Guiado: montagem da sessão (pura e determinística dado `rand`; testada em tests/guided-session.test.ts).
//
// Ordem: 1 introdução (do nível; sem ela, nenhuma) → todos os passos de aquecimento elegíveis, em ordem → atos sorteados (exibição → masturbação mútua → oral → posições → anal),
// sem repetir, até a duração → ATO FINAL. O final é SEMPRE o último segmento: 1 ato de fase `final` sorteado entre os
// publicados e prontos que as restrições da pessoa não excluem (sem nenhum apto, a sessão termina sem final, sem erro,
// e os que não estavam prontos ficam em `skipped.acts`). Tem imagem e falas por nível como um ato (instrução + incentivos),
// e o tempo dele é reservado ANTES de dividir o resto entre os atos regulares (como o final fixo de antes), então a soma
// continua cabendo na duração. Não existe mais fala geral `final`: o banco geral não é consultado para isso. Antes de cada
// ato (e do final, se há algo antes) vai uma fala de transição (se houver). Dentro de cada segmento:
// a instrução no começo (0 s, ou logo depois da transição) e, até o fim, falas de preenchimento: com falas `continuar`
// prontas, uma a cada 10–22 s (incentivo do ato quando há, senão `continuar`; nunca a mesma duas vezes seguidas nem as
// últimas usadas); sem elas, só os incentivos do ato a cada 35–60 s (comportamento antigo). Uma fala de brinquedo quando o
// casal tem um brinquedo que combina com o ato. O segmento nunca acaba antes da última fala + folga.
//
// Falas com marca de música ([playmusic]/[pausemusic]) vêm narradas em PARTES (um arquivo por parte): o plano emite um cue
// por parte, em sequência, e a parte depois da marca carrega `music`. A faixa só começa quando há um `play` tocado; se
// nenhuma fala até o primeiro cue do primeiro segmento de aquecimento (ou do primeiro ato, sem aquecimento) o traz, o plano
// o insere nesse cue.
//
// Silêncio `[pauseXs]` (lib/guided/tags.ts): é lido do TEXTO ATUAL da fala (não do que foi narrado) e vira espaço entre os
// cues (e antes do primeiro / depois do último), contado na duração da fala e, portanto, do segmento: nenhum cue se
// sobrepõe. Mudar só o número X não exige narrar de novo. Se o texto atual não casa com as partes narradas (marca posta
// ou tirada depois da narração, marca inválida), o plano usa as partes como estão, sem silêncio, e não quebra.
//
// O catálogo que chega aqui já passou pelo RLS (lib/actions/guided.ts lê com o papel da pessoa): sem Premium, só vêm as
// introduções. Quem decide o acesso é o banco; esta função só monta o roteiro. O que não está pronto (sem imagem, sem
// instrução ou sem incentivo com áudio) fica de fora SEM derrubar a sessão e é contado em `plan.skipped`.

import type { GuidedLevel, GuidedLineKind, GuidedOptions, GuidedPhase } from "@/lib/guided/options";
import { hasSilenceTags, stripMusicTags, tokenizeGuidedLine, type GuidedMusicAction } from "@/lib/guided/tags";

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

/** Parte narrada de uma fala dividida por marca de música. `path` null = só a ação de música (marca no fim da fala). */
export type CatalogLinePart = { path: string | null; seconds: number; music: GuidedMusicAction | null; text: string };

export type CatalogLine = {
  id: string;
  actId: string | null;
  kind: GuidedLineKind;
  level: GuidedLevel;
  toy: string | null;
  text: string;
  /** Só falas COM áudio entram no plano. */
  audioPath: string | null;
  /** Com partes, é a soma das partes faladas. */
  audioSeconds: number | null;
  /** Fala dividida em partes por marca de música; null/ausente = um arquivo só (`audioPath`). */
  audioParts?: readonly CatalogLinePart[] | null;
  position: number;
};

export type CatalogMusic = { id: string; title: string; audioPath: string | null };

export type GuidedCatalog = { acts: readonly CatalogAct[]; lines: readonly CatalogLine[]; music: readonly CatalogMusic[] };

export type GuidedCue = {
  /** Segundo, desde o início do segmento, em que a fala (ou a parte dela) começa. */
  at: number;
  lineId: string;
  kind: GuidedLineKind;
  /** Caminho em guided-media/ (a action troca por URL assinada). null = parte só com a ação de música. */
  audioPath: string | null;
  seconds: number;
  /** Texto sem as marcas de música (ainda com [breath] etc.). */
  text: string;
  /** Ação de música no começo desta parte. */
  music: GuidedMusicAction | null;
};

/** Fala do botão "Vamos para o próximo" (a tela sorteia uma). */
export type GuidedSkipLine = { lineId: string; audioPath: string; seconds: number; text: string };

export type SkippedStep = { actId: string; name: string; reason: "no_image" | "no_instruction" | "no_incentive" };

export type GuidedSegmentKind = "intro" | "aquecimento" | "ato" | "final";

export type GuidedSegment = {
  kind: GuidedSegmentKind;
  actId: string | null;
  name: string;
  /** Ilustração (caminho em guided-media/); null só na introdução (a tela mostra a narradora). O final (ato final) tem a do ato. */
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
  /** Primeira faixa (compatibilidade). */
  music: CatalogMusic | null;
  /** Lista na ordem de reprodução (inclui a primeira); vazia sem música. */
  musicTracks: CatalogMusic[];
  /** Falas `pular` prontas do nível (vazio na conta grátis). */
  skipLines: GuidedSkipLine[];
  /** Passos de aquecimento e atos que caberiam nas escolhas mas não estão prontos e ficaram de fora. */
  skipped: { warmups: SkippedStep[]; acts: SkippedStep[] };
};

/** Ritmo das falas (s). */
export const GUIDED_TIMING = {
  /** Intervalo entre o começo de duas falas dentro do segmento, SEM falas de preenchimento (só incentivos do ato). */
  cueGapMin: 35,
  cueGapMax: 60,
  /** Idem, COM falas `continuar` prontas. */
  fillGapMin: 10,
  fillGapMax: 22,
  /** Chance de preferir o incentivo do ato (quando há) ao `continuar` em cada vaga. */
  incentiveShare: 0.6,
  /** Quantas falas recentes não se repetem. */
  recentWindow: 5,
  /** Folga entre as partes de uma mesma fala (s). */
  partGap: 0.3,
  /** Silêncio mínimo depois de uma fala antes da próxima. */
  afterLine: 4,
  /** Folga no fim do segmento sem fala nova. */
  tailQuiet: 8,
  /** Pausa entre a transição e a instrução. */
  afterTransition: 1,
  /** Introdução: fala + respiro. */
  introPad: 3,
  /** Respiro depois da última fala do ato final (o segmento nunca acaba antes da última fala + esta folga). */
  finalPad: 15,
  /** Aquecimento: no máximo esta fração da duração pedida (os passos encolhem proporcionalmente). */
  warmupShare: 0.3,
  warmupMinStep: 25,
  /** Menor pedaço de ato que ainda vale a pena (s). */
  minActSeconds: 60,
} as const;

/**
 * Escala do tempo de cada ato pela duração pedida. O min/max do ato (padrão 180-300 s) vale para 45 min; sessões
 * curtas multiplicam os dois por este fator, para caberem mais atos em vez de 1 ou 2 atos longos. Entre as durações
 * da tabela interpola; fora dela vale a ponta. O fator também é o TETO do passo de "esticar" (ver buildGuidedPlan).
 * Com o catálogo do seed: 15 min -> 72-120 s por ato (4 a 5 atos), 30 min -> 135-225 s (6 a 7), 45 min -> 180-300 s.
 */
export const ACT_TIME_SCALE: readonly { minutes: number; scale: number }[] = [
  { minutes: 15, scale: 0.4 },
  { minutes: 30, scale: 0.75 },
  { minutes: 45, scale: 1 },
];

export function actTimeScale(minutes: number): number {
  const t = ACT_TIME_SCALE;
  if (minutes <= t[0].minutes) return t[0].scale;
  for (let i = 1; i < t.length; i++) {
    if (minutes <= t[i].minutes) {
      const a = t[i - 1];
      const b = t[i];
      return a.scale + ((b.scale - a.scale) * (minutes - a.minutes)) / (b.minutes - a.minutes);
    }
  }
  return t[t.length - 1].scale;
}

/** Ordem dos grupos de atos: exibição -> masturbação mútua -> oral -> posições -> anal. */
export const CATEGORY_ORDER = ["exibicao", "masturbacao", "oral", "posicao", "anal"];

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

/** Partes da fala para o plano: as gravadas (fala dividida por música) ou uma só com o arquivo da fala. */
function partsOf(l: CatalogLine): readonly CatalogLinePart[] {
  if (l.audioParts?.some((p) => p.path)) return l.audioParts;
  return [{ path: l.audioPath, seconds: Math.max(0.5, Number(l.audioSeconds) || 0), music: null, text: stripMusicTags(l.text) }];
}

/** Um passo da fala no plano: o áudio de uma parte (ou só a ação de música, `path` null), a `offset` s do começo da fala. */
type LineStep = { offset: number; path: string | null; seconds: number; music: GuidedMusicAction | null; text: string };
type LineLayout = { steps: LineStep[]; seconds: number };

/** Partes narradas (com arquivo) da fala, na ordem: as gravadas ou o arquivo único. */
function spokenPartsOf(l: CatalogLine): CatalogLinePart[] {
  return partsOf(l).filter((p) => p.path);
}

/**
 * Fala COM silêncio `[pauseXs]`: monta os passos pelo texto atual, casando cada trecho de texto com a parte narrada de
 * mesma ordem. null = sem marca válida ou o texto não casa com o que foi narrado (cai no plano sem silêncio).
 */
function silentLayout(l: CatalogLine): LineLayout | null {
  if (!hasSilenceTags(l.text)) return null;
  const tokens = tokenizeGuidedLine(l.text);
  const spoken = spokenPartsOf(l);
  if (spoken.length !== tokens.filter((t) => t.kind === "text").length) return null;
  const steps: LineStep[] = [];
  let t = 0; // fim do último trecho (fala ou silêncio)
  let afterSpeech = false; // logo depois de uma fala (a folga entre partes ainda vale)
  let pending: GuidedMusicAction | null = null;
  let k = 0;
  const startAt = () => (afterSpeech ? t + GUIDED_TIMING.partGap : t);
  for (const tok of tokens) {
    if (tok.kind === "music") {
      pending = tok.action;
    } else if (tok.kind === "silence") {
      // Uma ação de música que vem antes do silêncio acontece já, não depois da espera.
      if (pending) {
        steps.push({ offset: t, path: null, seconds: 0, music: pending, text: "" });
        pending = null;
      }
      t += tok.seconds;
      afterSpeech = false;
    } else {
      const part = spoken[k++];
      const at = startAt();
      steps.push({ offset: at, path: part.path, seconds: part.seconds, music: pending, text: part.text || tok.text });
      pending = null;
      t = at + part.seconds;
      afterSpeech = true;
    }
  }
  if (pending) {
    const at = startAt();
    steps.push({ offset: at, path: null, seconds: 0, music: pending, text: "" });
    t = at;
  }
  return { steps, seconds: t };
}

/** Passos e duração da fala (com silêncio, se tiver; senão uma parte atrás da outra com a folga entre elas). */
function layoutOf(l: CatalogLine): LineLayout {
  const silent = silentLayout(l);
  if (silent) return silent;
  const parts = partsOf(l);
  const steps: LineStep[] = [];
  let t = 0;
  for (const p of parts) {
    steps.push({ offset: t, path: p.path, seconds: p.seconds, music: p.music, text: p.text });
    t += p.seconds + GUIDED_TIMING.partGap;
  }
  // A folga só vale ENTRE as partes.
  return { steps, seconds: parts.reduce((s, p) => s + p.seconds, 0) + GUIDED_TIMING.partGap * (parts.length - 1) };
}

/** Duração total da fala no plano: partes + folgas entre elas + silêncios. */
const lineSeconds = (l: CatalogLine) => layoutOf(l).seconds;

const round2 = (n: number) => Math.round(n * 100) / 100;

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

/** Um cue por parte da fala, em sequência (`at` da parte seguinte = fim da anterior + folga, ou + o silêncio da marca). */
function cuesOf(line: CatalogLine, at: number): GuidedCue[] {
  return layoutOf(line).steps.map((s) => ({ at: round2(at + s.offset), lineId: line.id, kind: line.kind, audioPath: s.path, seconds: s.seconds, text: s.text, music: s.music }));
}

/** O ato entra? Móvel compatível, nenhuma restrição excluída, brinquedo exigido escolhido. */
export function actFits(act: Pick<CatalogAct, "furniture" | "tags" | "requiredToy">, options: Pick<GuidedOptions, "furniture" | "exclude" | "toys">): boolean {
  const furnitureOk = !act.furniture.length || !options.furniture.length || act.furniture.some((f) => (options.furniture as readonly string[]).includes(f));
  const tagsOk = !act.tags.some((t) => (options.exclude as readonly string[]).includes(t));
  const toyOk = !act.requiredToy || (options.toys as readonly string[]).includes(act.requiredToy);
  return furnitureOk && tagsOk && toyOk;
}

/**
 * Preenchimento `continuar`: sorteia entre as que não estão entre as últimas usadas (o histórico vale para a sessão
 * inteira, atravessa os segmentos), então nunca repete a anterior nem as `recentWindow` últimas.
 */
function fillerPicker(lines: readonly CatalogLine[], rand: () => number) {
  const used: string[] = [];
  const pick = (): CatalogLine | null => {
    if (!lines.length) return null;
    const window = used.slice(-Math.min(GUIDED_TIMING.recentWindow, lines.length - 1));
    const options = lines.filter((l) => !window.includes(l.id));
    const pool = options.length ? options : lines;
    return pool[Math.floor(rand() * pool.length)];
  };
  /** Só o que de fato entrou no plano conta como usado (uma fala sorteada que não coube não gasta a janela). */
  const note = (line: CatalogLine) => void used.push(line.id);
  return { pick, note };
}

/**
 * Preenche um segmento com falas: a primeira (instrução) em `start`, depois, até o fim, uma fala a cada 10–22 s
 * (`filler` pronto) ou a cada 35–60 s (só incentivos). Em cada vaga: o incentivo do ato (quando há, em ~60% das vezes)
 * ou o `continuar`; UMA fala de brinquedo no lugar da segunda. Nada começa depois de `seconds - tailQuiet`, e o
 * segmento cresce se a última fala (ou a instrução) passar disso.
 */
function fillCues(o: {
  seconds: number;
  start: number;
  first: CatalogLine | null;
  nextIncentive: () => CatalogLine | null;
  hasIncentives: boolean;
  filler: ReturnType<typeof fillerPicker> | null;
  toyLine: CatalogLine | null;
  rand: () => number;
}): { cues: GuidedCue[]; seconds: number } {
  const cues: GuidedCue[] = [];
  let lastStart = o.start;
  let prevEnd = o.start;
  const emit = (line: CatalogLine, at: number) => {
    cues.push(...cuesOf(line, at));
    lastStart = at;
    prevEnd = at + lineSeconds(line);
    if (line.kind === "continuar") o.filler?.note(line);
  };
  if (o.first) emit(o.first, o.start);

  const gapMin = o.filler ? GUIDED_TIMING.fillGapMin : GUIDED_TIMING.cueGapMin;
  const gapMax = o.filler ? GUIDED_TIMING.fillGapMax : GUIDED_TIMING.cueGapMax;
  const pick = (): CatalogLine | null => {
    if (!o.filler) return o.nextIncentive();
    const preferAct = o.hasIncentives && o.rand() < GUIDED_TIMING.incentiveShare;
    return (preferAct ? o.nextIncentive() : null) ?? o.filler.pick();
  };
  let toyPending = o.toyLine;
  let slot = 0;
  for (;;) {
    const at = Math.max(lastStart + randInt(o.rand, gapMin, gapMax), prevEnd + GUIDED_TIMING.afterLine);
    let line = slot === 1 && toyPending ? toyPending : pick();
    if (!line) break;
    // Não coube: uma fala curta de preenchimento ainda pode caber.
    if (at + lineSeconds(line) > o.seconds - GUIDED_TIMING.tailQuiet && o.filler) line = o.filler.pick();
    if (!line || at + lineSeconds(line) > o.seconds - GUIDED_TIMING.tailQuiet) break;
    if (line === toyPending) toyPending = null;
    emit(line, at);
    slot++;
  }
  // A duração nunca é menor que o fim da última fala (da instrução, se for só ela) + folga.
  const seconds = Math.max(o.seconds, Math.ceil(prevEnd + GUIDED_TIMING.tailQuiet));
  return { cues, seconds };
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
 * Regra da música: a faixa só começa quando um cue com `music: "play"` toca. Se nenhum cue até o primeiro do primeiro
 * segmento de aquecimento (ou do primeiro ato, se não houver aquecimento) o traz, ele recebe `play`. Um `pause` que vem
 * ANTES de qualquer `play` não conta como início: a música não pode ficar muda a sessão inteira. Se esse primeiro cue já
 * tinha `pause`, ele vira `play` e o `pause` segue num cue extra sem áudio logo depois (o pause continua valendo).
 */
function ensureMusicStart(segments: readonly GuidedSegment[]) {
  const body = segments.find((s) => s.kind === "aquecimento") ?? segments.find((s) => s.kind === "ato") ?? segments.find((s) => s.kind === "final");
  if (!body) return;
  for (const seg of segments) {
    for (let i = 0; i < seg.cues.length; i++) {
      const cue = seg.cues[i];
      if (cue.music === "play") return;
      if (seg === body) {
        const wasPause = cue.music === "pause";
        cue.music = "play";
        if (wasPause) {
          const at = round2(cue.at + cue.seconds + GUIDED_TIMING.partGap);
          seg.cues.splice(i + 1, 0, { at, lineId: cue.lineId, kind: cue.kind, audioPath: null, seconds: 0, text: "", music: "pause" });
        }
        return;
      }
    }
    if (seg === body) return;
  }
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
  const skipped: GuidedPlan["skipped"] = { warmups: [], acts: [] };

  // Música: a escolhida (se pronta) toca só ela; "aleatória" (ou escolhida sem áudio) = todas as prontas embaralhadas.
  const musicTracks = introOnly || options.music === "none" ? [] : pickMusicTracks(catalog.music, options.music, rand);
  const music = musicTracks[0] ?? null;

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
      cues: cuesOf(intro, 0),
    });
  }
  if (introOnly) return finish(segments, level, target, [], [], skipped);

  // "Vamos para o próximo": as falas `pular` prontas (a tela sorteia uma).
  const skipLines: GuidedSkipLine[] = pool("pular").map((l) => ({ lineId: l.id, audioPath: l.audioPath!, seconds: Math.max(0.5, Number(l.audioSeconds) || 0), text: stripMusicTags(l.text) }));

  const nextTransition = linePicker(pool("transicao"), rand);
  const fillers = pool("continuar");
  const filler = fillers.length ? fillerPicker(fillers, rand) : null;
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

  // Pronto = imagem + instrução com áudio; ato também precisa de incentivo com áudio, a menos que haja `continuar` para preencher.
  const notReady = (act: CatalogAct): SkippedStep["reason"] | null => {
    if (!act.imagePath) return "no_image";
    if (!forAct(act.id, "instrucao").length) return "no_instruction";
    if (act.phase !== "aquecimento" && !filler && !forAct(act.id, "incentivo").length) return "no_incentive";
    return null;
  };
  const ready = (act: CatalogAct) => notReady(act) === null;

  // Final: UM ato de fase `final` entre os prontos que as restrições não excluem (o mesmo `rand` do plano). O tempo é
  // reservado já, junto com a transição que o precede, para o resto dos atos caber no que sobra.
  const finalActs = catalog.acts.filter((a) => a.phase === "final" && actFits(a, options) && ready(a)).sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
  const finalAct = finalActs.length ? finalActs[Math.floor(rand() * finalActs.length)] : null;
  const transitionsAll = pool("transicao");
  const leadReserve = transitionsAll.length ? Math.ceil(Math.max(...transitionsAll.map(lineSeconds)) + GUIDED_TIMING.afterTransition) : 0;
  const finalBody = finalAct ? randInt(rand, finalAct.minSeconds, Math.max(finalAct.minSeconds, finalAct.maxSeconds)) : 0;
  // + o respiro final que passa da folga normal do segmento (finalPad - tailQuiet).
  const finalReserved = finalAct ? finalBody + leadReserve + Math.max(0, GUIDED_TIMING.finalPad - GUIDED_TIMING.tailQuiet) : 0;
  const fixed = segments.reduce((s, x) => s + x.seconds, 0) + finalReserved;

  // Passos e atos que caberiam nas escolhas, mas não estão prontos: ficam de fora e entram na contagem do relatório.
  for (const act of catalog.acts) {
    if (!actFits(act, options)) continue;
    const reason = notReady(act);
    if (reason) (act.phase === "aquecimento" ? skipped.warmups : skipped.acts).push({ actId: act.id, name: act.name, reason });
  }

  // 2) Aquecimento: todos os passos prontos, em ordem; no máximo warmupShare do tempo.
  const warmups = catalog.acts
    .filter((a) => a.phase === "aquecimento" && actFits(a, options) && ready(a))
    .sort((a, b) => a.position - b.position || a.slug.localeCompare(b.slug));
  const warmupWanted = warmups.map((a) => randInt(rand, a.minSeconds, Math.max(a.minSeconds, a.maxSeconds)));
  const warmupTotal = warmupWanted.reduce((s, x) => s + x, 0);
  const warmupCap = Math.max(0, Math.round(target * GUIDED_TIMING.warmupShare));
  const warmupScale = warmupTotal > warmupCap && warmupTotal > 0 ? warmupCap / warmupTotal : 1;
  warmups.forEach((act, i) => {
    const instruction = forAct(act.id, "instrucao");
    const first = instruction[Math.floor(rand() * instruction.length)];
    const wanted = Math.max(GUIDED_TIMING.warmupMinStep, Math.ceil(lineSeconds(first) + GUIDED_TIMING.afterLine), Math.round(warmupWanted[i] * warmupScale));
    const incentives = forAct(act.id, "incentivo");
    const filled = fillCues({ seconds: wanted, start: 0, first, nextIncentive: linePicker(incentives, rand), hasIncentives: incentives.length > 0, filler, toyLine: null, rand });
    segments.push({ kind: "aquecimento", actId: act.id, name: act.name, imagePath: act.imagePath, seconds: filled.seconds, cues: filled.cues });
  });

  // 3) Atos. Primeiro ESCOLHE entre os grupos (1 de cada grupo elegível, na ordem de CATEGORY_ORDER, enquanto o tempo dá; anal,
  // se não excluído, logo depois; o resto embaralhado) e só depois ORDENA exibição → masturbação → oral → posições → anal. Escolher já na ordem
  // dos grupos fazia sessões curtas terem só orais.
  const eligible = catalog.acts.filter((a) => a.phase === "ato" && actFits(a, options) && ready(a));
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
  // Reserva para a transição de cada ato (a mais longa), para o total nunca passar do pedido.
  let remaining = target - fixed - segments.filter((s) => s.kind === "aquecimento").reduce((s, x) => s + x.seconds, 0);
  const picked: { act: CatalogAct; body: number; cap: number }[] = [];
  const scale = actTimeScale(options.minutes);
  for (const act of pickOrder) {
    const lead = hasWarmup || picked.length > 0 ? leadReserve : 0;
    // Faixa do ato nesta duração: min/max escalados, nunca abaixo do piso nem de (maior instrução + respiro).
    const longest = Math.max(0, ...forAct(act.id, "instrucao").map(lineSeconds));
    const instructionFloor = Math.ceil(longest) + GUIDED_TIMING.afterLine + GUIDED_TIMING.tailQuiet;
    const lo = Math.max(GUIDED_TIMING.minActSeconds, instructionFloor, Math.round(act.minSeconds * scale));
    const hi = Math.max(lo, Math.round(act.maxSeconds * scale));
    if (remaining - lead < lo) break;
    const body = Math.min(randInt(rand, lo, hi), remaining - lead);
    picked.push({ act, body, cap: hi });
    remaining -= body + lead;
  }
  // Poucos atos para a duração: estica cada um até o teto escalado dele (mais falas, mais música), nunca além.
  for (const c of picked) {
    if (remaining <= 0) break;
    const add = Math.min(Math.max(0, c.cap - c.body), remaining);
    c.body += add;
    remaining -= add;
  }
  // Ordem final (estável dentro do grupo); a transição vai antes de cada ato que tem algo antes dele.
  const ordered = picked.map((p, i) => ({ ...p, i })).sort((a, b) => groupRank(a.act.category) - groupRank(b.act.category) || a.i - b.i);
  ordered.forEach(({ act, body }, idx) => {
    const transition = hasWarmup || idx > 0 ? nextTransition() : null;
    const lead = transition ? Math.ceil(lineSeconds(transition) + GUIDED_TIMING.afterTransition) : 0;
    const instruction = forAct(act.id, "instrucao");
    const first = instruction[Math.floor(rand() * instruction.length)];
    const cues: GuidedCue[] = [];
    let start = 0;
    if (transition) {
      cues.push(...cuesOf(transition, 0));
      start = lineSeconds(transition) + GUIDED_TIMING.afterTransition;
    }
    const incentives = forAct(act.id, "incentivo");
    const filled = fillCues({ seconds: body + lead, start, first, nextIncentive: linePicker(incentives, rand), hasIncentives: incentives.length > 0, filler, toyLine: toyLineFor(act), rand });
    segments.push({ kind: "ato", actId: act.id, name: act.name, imagePath: act.imagePath, seconds: filled.seconds, cues: [...cues, ...filled.cues] });
  });

  // 4) Final: o ato final sorteado, sempre por último. Transição antes dele se já há algo (além da introdução).
  if (finalAct) {
    const transition = segments.some((s) => s.kind !== "intro") ? nextTransition() : null;
    const lead = transition ? Math.ceil(lineSeconds(transition) + GUIDED_TIMING.afterTransition) : 0;
    const instruction = forAct(finalAct.id, "instrucao");
    const first = instruction[Math.floor(rand() * instruction.length)];
    const cues: GuidedCue[] = [];
    let start = 0;
    if (transition) {
      cues.push(...cuesOf(transition, 0));
      start = lineSeconds(transition) + GUIDED_TIMING.afterTransition;
    }
    const incentives = forAct(finalAct.id, "incentivo");
    const filled = fillCues({ seconds: finalBody + lead, start, first, nextIncentive: linePicker(incentives, rand), hasIncentives: incentives.length > 0, filler, toyLine: toyLineFor(finalAct), rand });
    // Respiro depois da última fala: o segmento não acaba cortando o áudio nem o silêncio que fecha a sessão.
    const lastEnd = Math.max(0, ...[...cues, ...filled.cues].map((c) => c.at + c.seconds));
    const seconds = Math.max(filled.seconds, Math.ceil(lastEnd + GUIDED_TIMING.finalPad));
    segments.push({ kind: "final", actId: finalAct.id, name: finalAct.name, imagePath: finalAct.imagePath, seconds, cues: [...cues, ...filled.cues] });
  }
  if (music) ensureMusicStart(segments);
  return finish(segments, level, target, musicTracks, skipLines, skipped);
}

function finish(segments: GuidedSegment[], level: GuidedLevel, target: number, musicTracks: CatalogMusic[], skipLines: GuidedSkipLine[], skipped: GuidedPlan["skipped"]): GuidedPlan {
  return { level, totalSeconds: segments.reduce((s, x) => s + x.seconds, 0), targetSeconds: target, segments, music: musicTracks[0] ?? null, musicTracks, skipLines, skipped };
}

/** Máximo de faixas na lista da sessão (cada uma vira uma URL assinada). */
export const MAX_MUSIC_TRACKS = 8;

/**
 * Lista de músicas da sessão, na ordem de reprodução. Específica pronta: só ela (loop no player). "random" ou específica
 * indisponível: todas as prontas embaralhadas (até `MAX_MUSIC_TRACKS`). Consome UM `rand()` (como antes, quando só
 * sorteava uma) e embaralha o resto com uma semente derivada dele, para não deslocar os sorteios seguintes do plano.
 */
export function pickMusicTracks(all: readonly CatalogMusic[], choice: GuidedOptions["music"], rand: () => number): CatalogMusic[] {
  const ready = all.filter((m) => m.audioPath);
  if (choice === "none" || !ready.length) return [];
  if (choice !== "random" && choice !== "none") {
    const chosen = ready.find((m) => m.id === choice);
    if (chosen) return [chosen];
  }
  const r = rand();
  const first = Math.floor(r * ready.length);
  const rest = ready.filter((_, i) => i !== first);
  const shuffle = seededRandom(Math.floor(r * 4294967296));
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(shuffle() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [ready[first], ...rest].slice(0, MAX_MUSIC_TRACKS);
}

/** Todos os caminhos de arquivo do plano (para assinar de uma vez). */
export function planMediaPaths(plan: GuidedPlan): string[] {
  const paths = new Set<string>();
  for (const s of plan.segments) {
    if (s.imagePath) paths.add(s.imagePath);
    for (const c of s.cues) if (c.audioPath) paths.add(c.audioPath);
  }
  for (const l of plan.skipLines) paths.add(l.audioPath);
  for (const m of plan.musicTracks) if (m.audioPath) paths.add(m.audioPath);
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
  // Preenchimento do banco geral substitui os incentivos do ato.
  const fillers = lines.some((l) => !l.actId && l.level === level && l.kind === "continuar" && hasAudio(l));
  return {
    instructions: instructions.length,
    incentives: incentives.length,
    withAudio: mine.filter(hasAudio).length,
    total: mine.length,
    /** Entra na sessão (com imagem, instrução e, nos atos, incentivo com áudio ou preenchimento `continuar`). Publicação é à parte. */
    ready: Boolean(act.imagePath) && instructions.some(hasAudio) && (act.phase === "aquecimento" || incentives.some(hasAudio) || fillers),
  };
}
