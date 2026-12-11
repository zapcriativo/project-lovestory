// Lista de músicas do Prazer Guiado: toca as faixas em sequência com crossfade curto e volta à primeira no fim.
// Mesma interface do SceneMusic (unlock/set/dispose), por composição: cada faixa é um SceneMusic (que continua
// igual para as histórias), e esta classe só decide quando trocar. Com uma faixa só, é o loop de sempre.

import { SceneMusic } from "@/components/scene-music";
import { shouldAdvance, shouldPreload, TRACK_CROSSFADE, TrackQueue } from "@/components/music-queue";

const TICK_MS = 500;

export class MusicPlaylist {
  private readonly queue: TrackQueue<string>;
  private current: SceneMusic | null = null;
  private upcoming: { url: string; music: SceneMusic } | null = null;
  private outgoing = new Set<{ music: SceneMusic; timer: ReturnType<typeof setTimeout> }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private volume = 0;
  private played = 0;
  private lastTick = 0;
  private disposed = false;

  constructor(
    urls: readonly string[],
    private readonly ctx: AudioContext,
  ) {
    this.queue = new TrackQueue(urls);
  }

  unlock() {
    if (this.disposed || this.current) return;
    const url = this.queue.current;
    if (!url) return;
    this.current = this.make(url);
    this.lastTick = Date.now();
    this.timer = setInterval(() => this.tick(), TICK_MS);
  }

  set(volume: number, seconds: number, opts: { rewind?: boolean } = {}) {
    this.volume = volume;
    this.current?.set(volume, seconds, opts);
  }

  dispose() {
    this.disposed = true;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.current?.dispose();
    this.current = null;
    this.upcoming?.music.dispose();
    this.upcoming = null;
    for (const o of this.outgoing) {
      clearTimeout(o.timer);
      o.music.dispose();
    }
    this.outgoing.clear();
  }

  private make(url: string): SceneMusic {
    const m = new SceneMusic(url, this.ctx);
    m.unlock();
    return m;
  }

  private tick() {
    const cur = this.current;
    if (this.disposed || !cur) return;
    const now = Date.now();
    const dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    // Só conta o que de fato está tocando: faixa já carregada (duração conhecida) e com volume (pausa/pausemusic não gasta a faixa).
    if (this.volume > 0 && cur.duration !== null) this.played += dt;

    if (cur.hasFailed) {
      // Faixa que não carrega: pula já, sem travar a sessão (se foi a última tocável, fica sem música).
      this.queue.fail();
      cur.dispose();
      this.current = null;
      this.upcoming?.music.dispose();
      this.upcoming = null;
      const url = this.queue.current;
      if (!url) return this.stopTicking();
      this.current = this.make(url);
      this.played = 0;
      if (this.volume > 0) this.current.set(this.volume, TRACK_CROSSFADE);
      return;
    }

    // Pré-carregada que falhou: sai da fila antes de a troca começar.
    if (this.upcoming?.music.hasFailed) {
      this.upcoming.music.dispose();
      this.upcoming = null;
      this.queue.failNext();
    }

    const duration = cur.duration;
    if (shouldPreload(this.played, duration) && !this.upcoming) {
      const next = this.queue.peek();
      if (next) this.upcoming = { url: next, music: this.make(next) };
    }
    if (this.volume > 0 && shouldAdvance(this.played, duration) && this.queue.advance()) this.crossfade(cur);
  }

  private crossfade(old: SceneMusic) {
    const url = this.queue.current;
    if (!url) return;
    const next = this.upcoming && this.upcoming.url === url ? this.upcoming.music : this.make(url);
    this.upcoming = null;
    this.current = next;
    this.played = 0;
    if (this.volume > 0) next.set(this.volume, TRACK_CROSSFADE);
    old.set(0, TRACK_CROSSFADE, { rewind: true });
    const entry = {
      music: old,
      timer: setTimeout(() => {
        old.dispose();
        this.outgoing.delete(entry);
      }, (TRACK_CROSSFADE + 0.5) * 1000),
    };
    this.outgoing.add(entry);
  }

  private stopTicking() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}

