// Som ambiente POR TRECHO: várias faixas em loop, uma por trecho da história; só a do trecho atual toca, e a troca
// entre trechos é um crossfade (a atual desce, a nova sobe).
//
// Cada faixa usa o motor de `loop-track.ts` (decodificada num AudioBuffer, GainNode próprio, volta emendada com
// crossfade) e TODAS dividem um único AudioContext (o iOS limita quantos contextos existem; um por faixa estouraria).
// Só a faixa atual e a próxima ficam baixadas/decodificadas: as mais distantes são descartadas da memória.
//
// Regras do navegador: o AudioContext só pode começar dentro de um gesto (toque/clique). `unlock()` deve ser
// chamado no handler do clique que liga o som (play da narração, botão do ambiente); depois disso, trocar de
// trecho por código (tempo da narração, rolagem) funciona, inclusive no iOS.
//
// Plano B (sem CORS no bucket, sem Web Audio ou rede falhando duas vezes na mesma faixa): não dá para fazer fade.
// Então o <audio data-ambient> comum da página troca o `src` entre os trechos (corte seco), melhor do que ficar
// no som do trecho errado. Vale até a página fechar. No iPhone o `volume` do elemento não funciona (toca no máximo).

import { createAudioContext, LoopTrack, rampGain } from "@/components/loop-track";

type Timing = { startParagraph: number; endParagraph: number; startSeconds: number | null; endSeconds: number | null };

/**
 * Trecho que contém o instante `seconds` da narração. null se algum trecho não tem segundos (sem narração):
 * quem chama decide pelo parágrafo. Antes do 1º vale o 1º; depois do último, o último.
 */
export function pickTrackBySeconds(tracks: readonly Timing[], seconds: number): number | null {
  if (!tracks.length || tracks.some((t) => t.startSeconds === null || t.endSeconds === null)) return null;
  const i = tracks.findIndex((t) => seconds < t.endSeconds!);
  return i === -1 ? tracks.length - 1 : i;
}

/** Trecho que contém o parágrafo (numeração de storyParagraphs). Antes do 1º vale o 1º; depois do último, o último. */
export function pickTrackByParagraph(tracks: readonly Timing[], paragraph: number): number {
  const i = tracks.findIndex((t) => paragraph <= t.endParagraph);
  return i === -1 ? Math.max(0, tracks.length - 1) : i;
}

export type AmbientSnapshot = {
  mode: "web" | "element" | "off";
  index: number | null;
  volume: number;
  tracks: { loaded: boolean; loading: boolean; playing: boolean; gain: number }[];
  elementSrc: string | null;
};

export class AmbientTracks {
  private ctx: AudioContext | null = null;
  private tracks: LoopTrack[] = [];
  private mode: "web" | "element" | "off" = "web";
  /** Trecho que deve soar (null = nenhum) e o volume/rampa pedidos por último. */
  private index: number | null = null;
  private volume = 0;
  private seconds = 1;
  /** Volume que cada faixa está indo para (0 = desligada) e o timer que a para depois de descer. */
  private targets: number[] = [];
  private stopTimers: (ReturnType<typeof setTimeout> | null)[] = [];
  /** Faixas que já foram tentadas de novo / que falharam de vez. */
  private retried = new Set<number>();
  private failed = new Set<number>();
  /** Plano B: qual trecho o <audio> está tocando e o volume aplicado. */
  private elIndex: number | null = null;
  private elVolume = -1;

  /**
   * @param urls uma URL por trecho, na ordem.
   * @param getElement o <audio data-ambient> comum da página, usado só no plano B.
   */
  constructor(
    private readonly urls: readonly string[],
    private readonly getElement: () => HTMLAudioElement | null,
  ) {
    this.targets = urls.map(() => 0);
    this.stopTimers = urls.map(() => null);
  }

  /** Chame dentro de um gesto da pessoa: cria (uma vez) o AudioContext compartilhado e retoma se suspenso. */
  unlock() {
    if (this.mode !== "web") return;
    if (!this.ctx) {
      const ctx = createAudioContext();
      if (!ctx) return this.enterElementMode(); // sem Web Audio: corte seco no <audio>
      this.ctx = ctx;
      this.tracks = this.urls.map((url) => new LoopTrack(ctx, ctx.destination, url));
    }
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
  }

  /**
   * Faz soar o trecho `index` (null = nenhum) a `volume` (0 = silêncio, mas guarda a posição). Troca de trecho =
   * crossfade de `seconds`: a faixa que sai desce e a que entra sobe. Pode ser chamada com frequência: só age
   * quando algo muda. A faixa que ainda está baixando entra assim que carrega (nunca toca a do trecho errado).
   */
  setActive(index: number | null, volume: number, seconds: number) {
    if (this.mode === "off") return;
    this.index = index !== null && index >= 0 && index < this.urls.length ? index : null;
    this.volume = this.index === null ? 0 : Math.max(0, volume);
    this.seconds = Math.max(0.05, seconds);
    if (this.mode === "element") this.applyElement();
    else this.applyWeb();
  }

  dispose() {
    this.mode = "off";
    this.clearTimers();
    for (const t of this.tracks) t.dispose();
    this.tracks = [];
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.getElement()?.pause();
  }

  /** Estado interno, para depuração/testes no navegador. */
  snapshot(): AmbientSnapshot {
    return {
      mode: this.mode,
      index: this.index,
      volume: this.volume,
      tracks: this.tracks.map((t) => ({ loaded: Boolean(t.buffer), loading: t.loading, playing: t.playing, gain: t.out.gain.value })),
      elementSrc: this.getElement()?.getAttribute("src") ?? null,
    };
  }

  // ------------------------------------------------------------------ Web Audio

  private applyWeb() {
    const ctx = this.ctx;
    if (!ctx || !this.tracks.length) return;
    const idx = this.index;
    if (this.volume > 0 && ctx.state !== "running") ctx.resume().catch(() => {});
    // Baixa só a atual e a próxima (a atual primeiro).
    if (idx !== null) {
      this.loadTrack(idx);
      if (idx + 1 < this.tracks.length) this.loadTrack(idx + 1);
      if (this.mode !== "web") return; // a atual falhou de vez: virou plano B
    }
    this.tracks.forEach((track, i) => {
      const want = i === idx ? this.volume : 0;
      // Ainda baixando: nada toca nesta faixa agora; ao carregar, `applyWeb` roda de novo com o pedido mais recente.
      if (!track.buffer) return;
      if (want > 0 && this.stopTimers[i]) {
        clearTimeout(this.stopTimers[i]!);
        this.stopTimers[i] = null;
      }
      if (this.targets[i] === want && (want === 0 || track.playing)) return; // nada mudou
      this.targets[i] = want;
      rampGain(ctx, track.out.gain, want, this.seconds);
      if (want > 0 && !track.playing) track.start();
      if (want === 0 && track.playing && !this.stopTimers[i]) {
        // Para as fontes só depois da rampa (guarda a posição; trecho que não é o atual recomeça do início).
        this.stopTimers[i] = setTimeout(() => {
          this.stopTimers[i] = null;
          if (this.targets[i] !== 0) return;
          track.stop(i !== this.index);
          this.trim();
        }, (this.seconds + 0.15) * 1000);
      }
    });
    this.trim();
  }

  /** Descarta da memória as faixas distantes (mais de uma de distância da atual) que já pararam. */
  private trim() {
    const idx = this.index;
    if (idx === null) return;
    this.tracks.forEach((track, i) => {
      if (Math.abs(i - idx) > 1 && track.buffer && !track.playing && this.targets[i] === 0) track.unload();
    });
  }

  private loadTrack(i: number) {
    const track = this.tracks[i];
    if (!track || track.buffer || track.loading) return;
    if (this.failed.has(i)) {
      if (i === this.index) this.enterElementMode();
      return;
    }
    track.load(
      () => {
        if (this.mode === "web") this.applyWeb(); // o pedido pode ter mudado enquanto baixava
      },
      () => this.onLoadError(i),
    );
  }

  /** Uma tentativa de novo (rede instável); falhou outra vez = sem CORS/URL expirada: a atual cai no plano B. */
  private onLoadError(i: number) {
    if (this.mode !== "web") return;
    if (!this.retried.has(i)) {
      this.retried.add(i);
      this.loadTrack(i);
      return;
    }
    this.failed.add(i);
    if (i === this.index) this.enterElementMode();
  }

  // ------------------------------------------------------------------ Plano B (<audio> comum)

  private enterElementMode() {
    if (this.mode !== "web") return;
    this.mode = "element";
    this.clearTimers();
    for (const t of this.tracks) t.dispose();
    this.tracks = [];
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.applyElement();
  }

  private applyElement() {
    const el = this.getElement();
    if (!el) return;
    const idx = this.index;
    if (idx === null || this.volume <= 0) {
      if (!el.paused) el.pause();
      return;
    }
    if (this.elIndex !== idx) {
      this.elIndex = idx;
      el.src = this.urls[idx]; // corte seco: o trecho novo substitui o anterior
    }
    if (this.elVolume !== this.volume) {
      this.elVolume = this.volume;
      el.volume = Math.min(1, this.volume);
    }
    if (el.paused) el.play().catch(() => {});
  }

  private clearTimers() {
    this.stopTimers.forEach((t, i) => {
      if (t) clearTimeout(t);
      this.stopTimers[i] = null;
    });
  }
}
