// Motor Web Audio de uma faixa em loop com crossfade de emenda, compartilhado pela música da cena
// (`scene-music.ts`) e pelo som ambiente por trecho (`ambient-tracks.ts`).
//
// A faixa é baixada uma vez, decodificada num AudioBuffer e tocada por fontes (AudioBufferSourceNode) que passam
// por um GainNode de saída (`out`, o volume da faixa: quem usa o motor dá as rampas nele). A volta da faixa (a
// história pode ser mais longa que a faixa) é emendada com crossfade: sempre há uma fonte tocando e a seguinte
// já agendada para entrar um pouco antes de a atual acabar.
//
// O AudioContext NÃO é criado aqui: quem usa cria dentro de um gesto da pessoa (regra do navegador/iOS) e passa
// o contexto e o nó de destino. Várias faixas podem dividir o mesmo contexto (o iOS limita quantos existem).

/** Tempo de crossfade (s) entre o fim da faixa e o recomeço dela. */
const LOOP_CROSSFADE = 3;

type Voice = { src: AudioBufferSourceNode; gain: GainNode; when: number; offset: number; next: number; cancelled: boolean };

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

/** Cria um AudioContext (null sem Web Audio ou fora do navegador). Chame dentro de um gesto. */
export function createAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const AC = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
  return AC ? new AC() : null;
}

export class LoopTrack {
  /** Volume da faixa: ligado ao destino; as rampas de entrada/saída são feitas nele. Começa em 0. */
  readonly out: GainNode;
  buffer: AudioBuffer | null = null;
  loading = false;
  /** Posição na faixa (s) para retomar depois de uma parada. */
  offset = 0;
  private voices: Voice[] = [];
  private disposed = false;

  constructor(
    private readonly ctx: AudioContext,
    destination: AudioNode,
    readonly url: string,
  ) {
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(destination);
  }

  /** Alguma fonte está tocando (ou agendada) agora. */
  get playing() {
    return this.voices.length > 0;
  }

  /**
   * Baixa e decodifica a faixa (uma vez). `onLoaded` ao ficar pronta; `onError` se o download/decodificação
   * falhar (sem CORS no bucket, URL expirada, rede, formato que o Web Audio não decodifica).
   */
  load(onLoaded: () => void, onError: () => void) {
    if (this.buffer || this.loading || this.disposed) return;
    this.loading = true;
    // Sem credenciais: a URL assinada do S3 já autoriza. Mas o bucket precisa devolver CORS para este `fetch`.
    fetch(this.url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => this.ctx.decodeAudioData(data))
      .then((buffer) => {
        this.loading = false;
        if (this.disposed) return;
        this.buffer = buffer;
        onLoaded();
      })
      .catch(() => {
        this.loading = false;
        if (!this.disposed) onError();
      });
  }

  /** Descarta o áudio decodificado (memória). Só com a faixa parada; baixa de novo se for pedida. */
  unload() {
    if (this.voices.length) return;
    this.buffer = null;
  }

  /** Começa a tocar em `offset` (a partir de `offset` guardado, se omitido) e já agenda a próxima volta, sempre uma à frente. */
  start(offset = this.offset) {
    if (!this.buffer || this.voices.length || this.disposed) return;
    const duration = this.buffer.duration;
    const xf = this.crossfade();
    const from = offset > 0 && offset < duration - xf * 2 ? offset : 0;
    const first = this.schedule(this.ctx.currentTime + 0.03, from, false);
    this.schedule(first.next, 0, true);
  }

  /** Para as fontes agora, guardando a posição para retomar (ou `rewind` = a próxima entrada recomeça). */
  stop(rewind = false) {
    const { ctx, buffer } = this;
    if (buffer && this.voices.length) {
      const now = ctx.currentTime;
      const playing = this.voices.filter((v) => v.when <= now).at(-1);
      this.offset = playing ? (now - playing.when + playing.offset) % buffer.duration : 0;
    }
    if (rewind) this.offset = 0;
    for (const v of this.voices) {
      v.cancelled = true;
      try {
        v.src.stop();
      } catch {}
    }
    this.voices = [];
  }

  dispose() {
    this.disposed = true;
    this.stop();
    this.buffer = null;
    try {
      this.out.disconnect();
    } catch {}
  }

  private crossfade() {
    return Math.min(LOOP_CROSSFADE, this.buffer!.duration / 4);
  }

  private schedule(when: number, offset: number, fadeIn: boolean): Voice {
    const ctx = this.ctx;
    const buffer = this.buffer!;
    const xf = this.crossfade();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(this.out);
    const next = when + (buffer.duration - offset) - xf;
    gain.gain.setValueAtTime(fadeIn ? 0 : 1, when);
    if (fadeIn) gain.gain.linearRampToValueAtTime(1, when + xf);
    gain.gain.setValueAtTime(1, next);
    gain.gain.linearRampToValueAtTime(0, next + xf);
    src.start(when, offset);
    src.stop(next + xf + 0.05);
    const voice: Voice = { src, gain, when, offset, next, cancelled: false };
    src.onended = () => {
      src.disconnect();
      gain.disconnect();
      this.voices = this.voices.filter((v) => v !== voice);
      // Terminou uma volta sozinha: agenda a seguinte depois da que já está tocando.
      const last = this.voices.at(-1);
      if (!voice.cancelled && !this.disposed && last && this.voices.length < 2) this.schedule(last.next, 0, true);
    };
    this.voices.push(voice);
    return voice;
  }
}

/**
 * Rampa linear do volume de um GainNode até `target` em `seconds`, partindo do valor de agora (mesmo no meio de
 * outra rampa): nunca salta de volume. O setValueAtTime explícito ancora a rampa em "agora" (sem ele, a primeira
 * rampa partiria do início do AudioContext e o volume pularia).
 */
export function rampGain(ctx: AudioContext, gain: AudioParam, target: number, seconds: number) {
  const now = ctx.currentTime;
  if (typeof gain.cancelAndHoldAtTime === "function") gain.cancelAndHoldAtTime(now);
  else gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  gain.linearRampToValueAtTime(target, now + seconds);
}
