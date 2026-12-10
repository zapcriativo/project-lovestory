// Prazer Guiado: linha do tempo da sessão (lógica pura do player, testada em tests/guided-timeline.test.ts).
//
// O relógio anda por segundos de segmento (`seconds`), não pelo fim dos áudios. Cada segmento tem falas (`cues`) em
// `at` segundos desde o começo dele; entre elas só toca a música. Regras:
//  - uma fala por vez: se outra ainda toca quando chega o `at` da próxima, a próxima entra na fila e toca assim que a
//    voz livrar; se atrasar mais que `LATE_CUE_SECONDS`, é descartada (a ação de música dela vale mesmo assim);
//  - o segmento só termina quando acaba o tempo E a fala em andamento (e as da fila ainda no prazo): o relógio fica
//    parado na divisa até a voz livrar, no máximo `HOLD_MAX_SECONDS` (rede de segurança contra áudio travado);
//  - cue pode ter só uma ação de música (`audioUrl` nulo) ou uma ação que vale no início do áudio;
//  - pular um segmento aplica a última ação de música dos cues pulados, para a música continuar coerente.

/** Fala que já passou há mais que isso (fila cheia, aba em segundo plano) não é tocada. */
export const LATE_CUE_SECONDS = 4;
/** Quanto o relógio espera, no máximo, uma fala acabar na divisa de um segmento. */
export const HOLD_MAX_SECONDS = 20;
/** O relógio nunca anda mais que isso por batida (aba em segundo plano não "pula" a sessão). */
export const MAX_TICK_SECONDS = 1;
const EPS = 0.001;

export type MusicAction = "play" | "pause";

export type TimelineCue = {
  /** Segundo, desde o começo do segmento, em que a fala (ou a ação de música) acontece. */
  at: number;
  /** null = cue só com ação de música. */
  audioUrl: string | null;
  music?: MusicAction | null;
};

export type TimelineSegment<C extends TimelineCue = TimelineCue> = { seconds: number; cues: readonly C[] };

/** Fala que o player deve tocar agora. */
export type PlayRequest<C extends TimelineCue = TimelineCue> = { key: string; segment: number; index: number; cue: C };

export type TickResult<C extends TimelineCue = TimelineCue> = {
  elapsed: number;
  /** Chegou ao fim da sessão (tempo total E nenhuma fala pendente). */
  finished: boolean;
  /** Última ação de música que venceu neste passo (null = nenhuma). */
  music: MusicAction | null;
  /** Fala para tocar (no máximo uma por passo). */
  play: PlayRequest<C> | null;
};

type Queued<C extends TimelineCue> = PlayRequest<C> & { when: number };
type MusicEvent = { when: number; action: MusicAction };

const lastAction = (events: MusicEvent[]): MusicAction | null => {
  if (!events.length) return null;
  // Estável: em empate de tempo vale a que veio por último.
  let best = events[0];
  for (const e of events) if (e.when >= best.when) best = e;
  return best.action;
};

export class GuidedTimeline<C extends TimelineCue = TimelineCue> {
  readonly starts: number[];
  readonly total: number;
  /** Segundos de sessão já percorridos. */
  elapsed = 0;
  private fired = new Set<string>();
  private queue: Queued<C>[] = [];
  private held = 0;

  constructor(readonly segments: readonly TimelineSegment<C>[]) {
    const starts: number[] = [];
    let acc = 0;
    for (const s of segments) {
      starts.push(acc);
      acc += Math.max(0, s.seconds);
    }
    this.starts = starts;
    this.total = acc;
  }

  /** Há alguma marca de música em algum cue? Sem nenhuma (roteiro antigo), a música toca desde o começo. */
  get hasMusicTags(): boolean {
    return this.segments.some((s) => s.cues.some((c) => c.music === "play" || c.music === "pause"));
  }

  /** Estado inicial da música: parada até o primeiro `play`, a não ser em roteiro sem marcas. */
  initialMusic(): MusicAction | null {
    return this.hasMusicTags ? null : "play";
  }

  segmentIndexAt(t: number): number {
    let idx = 0;
    for (let i = 0; i < this.starts.length; i++) if (this.starts[i] <= t) idx = i;
    return idx;
  }

  /** Falas na fila esperando a voz livrar. */
  get pending(): number {
    return this.queue.length;
  }

  private hasUnfiredAudio(si: number): boolean {
    return this.segments[si].cues.some((c, ci) => Boolean(c.audioUrl) && !this.fired.has(`${si}:${ci}`) && c.at <= this.segments[si].seconds);
  }

  private segmentEnd(si: number): number {
    return this.starts[si] + this.segments[si].seconds;
  }

  /**
   * Anda `dt` segundos. `voiceBusy`: uma fala está tocando agora (a voz só toca uma por vez). Devolve o novo tempo,
   * a fala a tocar (se houver), a ação de música e se a sessão acabou.
   */
  tick(dt: number, voiceBusy: boolean): TickResult<C> {
    const segs = this.segments;
    if (!segs.length || this.total <= 0) return { elapsed: this.elapsed, finished: true, music: null, play: null };
    const step = Math.min(Math.max(dt, 0), MAX_TICK_SECONDS);
    const t0 = this.elapsed;
    const si0 = this.segmentIndexAt(t0);
    let t = Math.min(this.total, t0 + step);
    const events: MusicEvent[] = [];

    // 1) Divisa do segmento: espera a fala em andamento (e as da fila ou ainda por tocar) antes de seguir. Decidido
    // antes de disparar, para a fala do próximo segmento não começar enquanto a anterior ainda fecha.
    const end = this.segmentEnd(si0);
    if (t >= end) {
      const busy = voiceBusy || this.queue.length > 0 || this.hasUnfiredAudio(si0);
      if (busy && this.held < HOLD_MAX_SECONDS) {
        this.held += step;
        t = Math.min(t, end - EPS);
      } else this.held = 0;
    } else this.held = 0;

    // 2) Dispara o que venceu, segmento por segmento (se não houve espera, cruzar a divisa não perde as falas do fim
    // do segmento anterior).
    const siEnd = this.segmentIndexAt(t);
    for (let si = si0; si <= siEnd && si < segs.length; si++) {
      const local = Math.min(t, this.segmentEnd(si)) - this.starts[si];
      segs[si].cues.forEach((cue, ci) => {
        const key = `${si}:${ci}`;
        if (this.fired.has(key) || cue.at > local) return;
        this.fired.add(key);
        const when = this.starts[si] + cue.at;
        if (!cue.audioUrl) {
          if (cue.music) events.push({ when, action: cue.music });
          return;
        }
        this.queue.push({ key, segment: si, index: ci, cue, when });
      });
    }

    // 3) Fila: descarta as atrasadas demais e toca a próxima se a voz está livre.
    this.queue = this.queue.filter((q) => {
      const late = t - q.when > LATE_CUE_SECONDS;
      if (late && q.cue.music) events.push({ when: q.when, action: q.cue.music });
      return !late;
    });
    let play: PlayRequest<C> | null = null;
    if (!voiceBusy && this.queue.length) {
      const q = this.queue.shift()!;
      play = { key: q.key, segment: q.segment, index: q.index, cue: q.cue };
      if (q.cue.music) events.push({ when: q.when, action: q.cue.music });
    }

    this.elapsed = t;
    return { elapsed: t, finished: t >= this.total, music: lastAction(events), play };
  }

  /**
   * Vai para o começo do segmento `next` (ou para o fim da sessão, se `next` passa do último). Descarta a fila e as
   * falas ainda não tocadas do segmento atual e devolve a última ação de música entre elas (o `play` que ficou para
   * trás não se perde).
   */
  skipTo(next: number): MusicAction | null {
    const events: MusicEvent[] = [];
    for (const q of this.queue) if (q.cue.music) events.push({ when: q.when, action: q.cue.music });
    this.queue = [];
    const from = this.segmentIndexAt(this.elapsed);
    const upTo = Math.min(next, this.segments.length);
    for (let si = from; si < upTo; si++) {
      this.segments[si].cues.forEach((cue, ci) => {
        const key = `${si}:${ci}`;
        if (this.fired.has(key)) return;
        this.fired.add(key);
        if (cue.music) events.push({ when: this.starts[si] + cue.at, action: cue.music });
      });
    }
    this.held = 0;
    this.elapsed = next >= this.segments.length ? this.total : this.starts[Math.max(0, next)];
    return lastAction(events);
  }
}

/** Sorteia uma fala de pular, sem repetir a última usada (a menos que só exista uma). */
export function pickSkipLine<L extends { lineId: string }>(lines: readonly L[], lastId: string | null, rand: () => number = Math.random): L | null {
  if (!lines.length) return null;
  const pool = lines.length > 1 ? lines.filter((l) => l.lineId !== lastId) : lines;
  return pool[Math.floor(rand() * pool.length) % pool.length];
}

/** Marcas de narração, de música e de silêncio ([pause8s]) que nunca aparecem na legenda. */
const MARKS = /\[\s*(?:breath|sigh|moan|moan_loud|moan_whisper|pause|playmusic|pausemusic|pause\s*[-+]?\d[\d.,]*\s*s)\s*\]/gi;

/**
 * Texto da legenda: tira as marcas conhecidas ([breath], [moan_loud], [pause], [pause8s], [playmusic]…) e qualquer outra entre
 * colchetes ou tags de etiqueta, e ajeita os espaços.
 */
export function cleanCaption(text: string): string {
  return text
    .replace(MARKS, " ")
    .replace(/\[[^\]]*\]/g, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,!?…])/g, "$1")
    .trim();
}

/**
 * Aviso para a leitora quando a sessão saiu bem mais curta que o pedido (o servidor marca `skipped.short`; sem a marca,
 * vale menos de 70% do tempo pedido). Sem detalhe técnico: só quantos passos/atos ficaram de fora. null = sem aviso.
 */
export function shortSessionNotice(o: { locked: boolean; totalSeconds: number; targetSeconds: number; skipped?: { warmups: number; acts: number; short: boolean } | null }): string | null {
  if (o.locked || o.targetSeconds <= 0) return null;
  const short = Boolean(o.skipped?.short) || o.totalSeconds < o.targetSeconds * 0.7;
  if (!short) return null;
  const head = `Esta sessão ficou mais curta que os ${Math.round(o.targetSeconds / 60)} min pedidos.`;
  const w = o.skipped?.warmups ?? 0;
  const a = o.skipped?.acts ?? 0;
  if (w + a === 0) return `${head} Há pouco conteúdo pronto para essas escolhas.`;
  const items = [w ? `${w} ${w === 1 ? "passo" : "passos"}` : "", a ? `${a} ${a === 1 ? "ato" : "atos"}` : ""].filter(Boolean);
  return `${head} ${items.join(" e ")} ${w + a === 1 ? "ficou" : "ficaram"} de fora por falta de imagem ou fala pronta.`;
}
