// Lógica pura da lista de músicas do Prazer Guiado (sem Web Audio): qual faixa toca, quando passar para a próxima,
// volta à primeira no fim e pular faixa que falhou. O motor de áudio fica em `music-playlist.ts`.

/** Crossfade entre faixas (s). */
export const TRACK_CROSSFADE = 2;
/** Quanto antes do fim (s) a próxima faixa começa a baixar. */
export const PRELOAD_AHEAD = 20;

export class TrackQueue<T> {
  private index = 0;
  private readonly failed = new Set<number>();

  constructor(private readonly items: readonly T[]) {}

  /** Faixa atual (null se a lista está vazia ou todas falharam). */
  get current(): T | null {
    return this.failed.has(this.index) ? null : (this.items[this.index] ?? null);
  }

  /** Próxima faixa tocável diferente da atual (circular), sem avançar. null se não há outra (loop da atual). */
  peek(): T | null {
    const i = this.nextIndex();
    return i === null ? null : this.items[i];
  }

  /** Avança para a próxima tocável (volta à primeira depois da última). false = não há outra: continua na atual. */
  advance(): boolean {
    const i = this.nextIndex();
    if (i === null) return false;
    this.index = i;
    return true;
  }

  /** Marca a atual como com erro. Avança se houver outra; devolve se mudou de faixa. `current` vira null se não sobrou nenhuma. */
  fail(): boolean {
    this.failed.add(this.index);
    return this.advance();
  }

  /** Marca como com erro a faixa que `peek()` devolveria (pré-carregada que falhou), sem sair da atual. */
  failNext(): void {
    const i = this.nextIndex();
    if (i !== null) this.failed.add(i);
  }

  private nextIndex(): number | null {
    const n = this.items.length;
    for (let step = 1; step < n; step++) {
      const i = (this.index + step) % n;
      if (!this.failed.has(i)) return i;
    }
    return null;
  }
}

/** Crossfade de emenda do LoopTrack (s): ele agenda a volta da faixa essa folga antes do fim (limitado a 1/4 da duração). */
const LOOP_SEAM = 3;

/**
 * Hora de passar para a próxima faixa. O crossfade da lista (2 s) tem de TERMINAR antes de o LoopTrack agendar a volta
 * da faixa atual (`duração - emenda`), senão a faixa que sai recomeça por baixo da transição. Só vale com a faixa
 * tocando de fato (`played` > 0) e nunca antes da metade da faixa (faixa curtíssima não gira sem parar).
 */
export function shouldAdvance(playedSeconds: number, durationSeconds: number | null, crossfade = TRACK_CROSSFADE): boolean {
  if (durationSeconds === null || durationSeconds <= 0 || playedSeconds <= 0) return false;
  const seam = Math.min(LOOP_SEAM, durationSeconds / 4);
  return playedSeconds >= Math.max(durationSeconds / 2, durationSeconds - seam - crossfade - 0.3);
}

/** Hora de começar a baixar a próxima. */
export function shouldPreload(playedSeconds: number, durationSeconds: number | null): boolean {
  return durationSeconds !== null && durationSeconds > 0 && playedSeconds >= durationSeconds - PRELOAD_AHEAD;
}
