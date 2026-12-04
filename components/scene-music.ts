// Música da cena íntima principal: toca baixinho por cima do som ambiente, entra e sai em rampa de volume.
//
// Por que Web Audio (e não um <audio> com `volume`): o Safari do iPhone ignora `audio.volume` (sempre 1), então
// um fade feito no elemento viraria música alta entrando de uma vez. Aqui a faixa é baixada uma vez, decodificada
// num AudioBuffer e tocada por um GainNode — o fade é uma rampa no relógio do áudio (sem estalos, igual em todo
// navegador). Bônus: a volta da faixa (a cena pode ser mais longa que a música) é emendada com crossfade.
//
// Regras do navegador: o AudioContext só pode começar dentro de um gesto (toque/clique). `unlock()` deve ser
// chamado no handler do clique que liga o som (play da narração, botão do ambiente); depois disso, ligar e
// desligar a música por código (tempo da narração, rolagem) funciona, inclusive no iOS.

/** Tempo de crossfade (s) entre o fim da faixa e o recomeço dela. */
const LOOP_CROSSFADE = 3;

type Voice = { src: AudioBufferSourceNode; gain: GainNode; when: number; offset: number; next: number; cancelled: boolean };

type WebkitWindow = Window & { webkitAudioContext?: typeof AudioContext };

export class SceneMusic {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  private buffer: AudioBuffer | null = null;
  private loading = false;
  private failed = false;
  private voices: Voice[] = [];
  /** Volume pedido agora (0 = desligada) e a duração da rampa até ele. */
  private target = 0;
  private rampSeconds = 1;
  /** Posição na faixa (s) para retomar depois de uma pausa. */
  private offset = 0;
  private rewindOnStop = false;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly url: string) {}

  /** Chame dentro de um gesto da pessoa: cria/retoma o AudioContext e começa a baixar a faixa. */
  unlock() {
    if (this.failed || typeof window === "undefined") return;
    if (!this.ctx) {
      const AC = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext;
      if (!AC) {
        this.failed = true; // sem Web Audio: segue sem música (o resto do áudio continua igual)
        return;
      }
      this.ctx = new AC();
      this.out = this.ctx.createGain();
      this.out.gain.value = 0;
      this.out.connect(this.ctx.destination);
    }
    if (this.ctx.state !== "running") this.ctx.resume().catch(() => {});
    this.load();
  }

  /**
   * Liga (`volume` > 0) ou desliga (0) a música com uma rampa de `seconds`, partindo do volume atual.
   * `rewind`: ao terminar de desligar, a próxima entrada começa do início da faixa (saiu da cena);
   * sem ele, retoma de onde parou (pausa da narração no meio da cena).
   */
  set(volume: number, seconds: number, { rewind = false }: { rewind?: boolean } = {}) {
    if (volume === 0) {
      this.rewindOnStop = this.rewindOnStop || rewind;
      if (this.rewindOnStop && this.voices.length === 0) {
        this.offset = 0; // já estava parada
        this.rewindOnStop = false;
      }
    } else this.rewindOnStop = false;
    if (volume === this.target) return; // já indo para esse volume: não reinicia a rampa
    this.target = volume;
    this.rampSeconds = Math.max(0.05, seconds);
    this.apply();
  }

  dispose() {
    this.failed = true;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    this.stopVoices();
    this.ctx?.close().catch(() => {});
    this.ctx = null;
    this.out = null;
  }

  private load() {
    if (this.buffer || this.loading || !this.ctx) return;
    this.loading = true;
    const ctx = this.ctx;
    // Sem credenciais: a URL assinada do Storage já autoriza (e responde com CORS aberto).
    fetch(this.url)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((data) => ctx.decodeAudioData(data))
      .then((buffer) => {
        this.buffer = buffer;
        this.apply(); // pode ter sido pedida enquanto baixava
      })
      .catch(() => {
        this.failed = true; // URL expirada, rede, formato: a leitura segue sem música
      })
      .finally(() => {
        this.loading = false;
      });
  }

  private apply() {
    const { ctx, out, buffer } = this;
    if (!ctx || !out || !buffer || this.failed) return;
    if (this.target > 0 && ctx.state !== "running") ctx.resume().catch(() => {});
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    const now = ctx.currentTime;
    const gain = out.gain;
    // Congela no valor de agora (mesmo no meio de outra rampa) e rampa a partir dele: nunca salta de volume.
    // O setValueAtTime explícito ancora a rampa em "agora" (sem ele, a primeira rampa partiria do início do
    // AudioContext e o volume pularia).
    if (typeof gain.cancelAndHoldAtTime === "function") gain.cancelAndHoldAtTime(now);
    else gain.cancelScheduledValues(now);
    gain.setValueAtTime(gain.value, now);
    if (this.target > 0 && this.voices.length === 0) this.start(this.offset);
    gain.linearRampToValueAtTime(this.target, now + this.rampSeconds);
    if (this.target === 0 && this.voices.length > 0) {
      // Para as fontes só depois da rampa terminar (guarda a posição para retomar).
      this.stopTimer = setTimeout(() => {
        this.stopTimer = null;
        if (this.target === 0) this.stopVoices();
      }, (this.rampSeconds + 0.15) * 1000);
    }
  }

  /** Começa a tocar em `offset` e já agenda a próxima volta (crossfade), sempre uma à frente. */
  private start(offset: number) {
    const ctx = this.ctx!;
    const duration = this.buffer!.duration;
    const xf = this.crossfade();
    const from = offset > 0 && offset < duration - xf * 2 ? offset : 0;
    const first = this.schedule(ctx.currentTime + 0.03, from, false);
    this.schedule(first.next, 0, true);
  }

  private crossfade() {
    return Math.min(LOOP_CROSSFADE, this.buffer!.duration / 4);
  }

  private schedule(when: number, offset: number, fadeIn: boolean): Voice {
    const ctx = this.ctx!;
    const buffer = this.buffer!;
    const xf = this.crossfade();
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    src.connect(gain);
    gain.connect(this.out!);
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
      if (!voice.cancelled && last && this.voices.length < 2) this.schedule(last.next, 0, true);
    };
    this.voices.push(voice);
    return voice;
  }

  private stopVoices() {
    const ctx = this.ctx;
    if (ctx && this.buffer && this.voices.length) {
      const now = ctx.currentTime;
      const playing = this.voices.filter((v) => v.when <= now).at(-1);
      this.offset = playing ? (now - playing.when + playing.offset) % this.buffer.duration : 0;
    }
    if (this.rewindOnStop) this.offset = 0;
    this.rewindOnStop = false;
    for (const v of this.voices) {
      v.cancelled = true;
      try {
        v.src.stop();
      } catch {}
    }
    this.voices = [];
  }
}
