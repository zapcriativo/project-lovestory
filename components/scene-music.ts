// Música da cena íntima principal: toca baixinho por cima do som ambiente, entra e sai em rampa de volume.
//
// Por que Web Audio (e não um <audio> com `volume`): o Safari do iPhone ignora `audio.volume` (sempre 1), então
// um fade feito no elemento viraria música alta entrando de uma vez. Aqui a faixa é baixada uma vez, decodificada
// num AudioBuffer e tocada por um GainNode — o fade é uma rampa no relógio do áudio (sem estalos, igual em todo
// navegador). Bônus: a volta da faixa (a cena pode ser mais longa que a música) é emendada com crossfade.
//
// Plano B (sem CORS): o `fetch` da faixa é uma requisição entre origens (o app e o bucket S3 ficam em domínios
// diferentes) e só funciona se o bucket devolver CORS. Sem CORS (ex.: bucket do Railway sem configuração) a
// música falhava calada, enquanto o som ambiente (um <audio> comum, que não precisa de CORS) tocava normal.
// Agora, se o download/decodificação falhar, a faixa toca num <audio> comum em loop, com a rampa de volume feita
// por timer. No iPhone o `volume` do elemento não funciona; ali o plano B não liga (melhor sem música que alta).
//
// O motor de faixa em loop com crossfade de emenda mora em `loop-track.ts` (compartilhado com o ambiente por trecho).
//
// Regras do navegador: o AudioContext só pode começar dentro de um gesto (toque/clique). `unlock()` deve ser
// chamado no handler do clique que liga o som (play da narração, botão do ambiente); depois disso, ligar e
// desligar a música por código (tempo da narração, rolagem) funciona, inclusive no iOS.

import { createAudioContext, LoopTrack, rampGain } from "@/components/loop-track";

export class SceneMusic {
  private ctx: AudioContext | null = null;
  private track: LoopTrack | null = null;
  private failed = false;
  /** Volume pedido agora (0 = desligada) e a duração da rampa até ele. */
  private target = 0;
  private rampSeconds = 1;
  private rewindOnStop = false;
  private stopTimer: ReturnType<typeof setTimeout> | null = null;
  /** Plano B: <audio> comum (sem Web Audio) e o timer da rampa de volume dele. */
  private el: HTMLAudioElement | null = null;
  private rampTimer: ReturnType<typeof setInterval> | null = null;

  /**
   * `ctx`: AudioContext já criado (e destravado) dentro do gesto da pessoa por quem chama, para quando a faixa só é
   * conhecida depois de uma resposta do servidor (Prazer Guiado). Quem passa o contexto também o fecha.
   */
  constructor(
    private readonly url: string,
    ctx: AudioContext | null = null,
  ) {
    this.ctx = ctx;
    this.ownsCtx = !ctx;
  }
  private readonly ownsCtx: boolean;

  /** Chame dentro de um gesto da pessoa: cria/retoma o AudioContext e começa a baixar a faixa. */
  unlock() {
    if (this.failed || typeof window === "undefined") return;
    if (!this.ctx) {
      const ctx = createAudioContext();
      if (!ctx) {
        this.failed = true; // sem Web Audio: segue sem música (o resto do áudio continua igual)
        return;
      }
      this.ctx = ctx;
    }
    if (!this.track) this.track = new LoopTrack(this.ctx, this.ctx.destination, this.url);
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
      if (this.rewindOnStop && (this.el ? this.el.paused : !this.track?.playing)) {
        if (this.el) this.el.currentTime = 0;
        if (this.track) this.track.offset = 0; // já estava parada
        this.rewindOnStop = false;
      }
    } else this.rewindOnStop = false;
    if (volume === this.target) return; // já indo para esse volume: não reinicia a rampa
    this.target = volume;
    this.rampSeconds = Math.max(0.05, seconds);
    this.apply();
  }

  /** Duração da faixa (s), quando já carregada; null antes disso. Só leitura (usado pela lista do Prazer Guiado). */
  get duration(): number | null {
    const d = this.track?.buffer?.duration ?? this.el?.duration;
    return d && Number.isFinite(d) ? d : null;
  }

  /** A faixa não pôde ser carregada/tocada (nem pelo plano B) ou foi descartada. */
  get hasFailed(): boolean {
    return this.failed;
  }

  dispose() {
    this.failed = true;
    if (this.stopTimer) clearTimeout(this.stopTimer);
    if (this.rampTimer) clearInterval(this.rampTimer);
    if (this.el) {
      this.el.pause();
      this.el.removeAttribute("src");
      this.el.load();
      this.el = null;
    }
    this.track?.dispose();
    this.track = null;
    if (this.ownsCtx) this.ctx?.close().catch(() => {});
    this.ctx = null;
  }

  private load() {
    const track = this.track;
    if (!track || track.buffer || this.el) return;
    track.load(
      () => this.apply(), // pode ter sido pedida enquanto baixava
      () => {
        // Sem CORS no bucket, URL expirada, rede ou formato que o Web Audio não decodifica: tenta o plano B.
        if (!this.useElement()) this.failed = true; // a leitura segue sem música
      },
    );
  }

  /** Liga o plano B (<audio> comum). false se o navegador não deixa controlar o volume do elemento (iPhone). */
  private useElement(): boolean {
    if (this.failed || typeof window === "undefined") return false;
    const el = new Audio();
    el.loop = true;
    el.preload = "auto";
    el.volume = 0.5;
    if (Math.abs(el.volume - 0.5) > 0.01) return false;
    el.volume = 0;
    el.addEventListener("error", () => {
      this.failed = true; // não carregou nem como elemento
      if (this.rampTimer) clearInterval(this.rampTimer);
      this.rampTimer = null;
    });
    el.src = this.url;
    this.el = el;
    this.apply(); // pode ter sido pedida enquanto o download falhava
    return true;
  }

  /** Plano B: rampa de volume do <audio> por timer (o `volume` do elemento não tem rampa própria). */
  private applyElement() {
    const el = this.el;
    if (!el || this.failed) return;
    if (this.rampTimer) clearInterval(this.rampTimer);
    this.rampTimer = null;
    const from = el.volume;
    const to = this.target;
    if (to > 0 && el.paused) el.play().catch(() => {});
    const started = Date.now();
    const total = this.rampSeconds * 1000;
    const step = () => {
      const k = Math.min(1, (Date.now() - started) / total);
      el.volume = Math.min(1, Math.max(0, from + (to - from) * k));
      if (k < 1) return;
      if (this.rampTimer) clearInterval(this.rampTimer);
      this.rampTimer = null;
      if (to === 0) {
        el.pause(); // guarda a posição para retomar; saiu da cena = recomeça
        if (this.rewindOnStop) el.currentTime = 0;
        this.rewindOnStop = false;
      }
    };
    this.rampTimer = setInterval(step, 50);
    step();
  }

  private apply() {
    if (this.el) return this.applyElement();
    const { ctx, track } = this;
    if (!ctx || !track?.buffer || this.failed) return;
    if (this.target > 0 && ctx.state !== "running") ctx.resume().catch(() => {});
    if (this.stopTimer) {
      clearTimeout(this.stopTimer);
      this.stopTimer = null;
    }
    rampGain(ctx, track.out.gain, this.target, this.rampSeconds);
    if (this.target > 0 && !track.playing) track.start();
    if (this.target === 0 && track.playing) {
      // Para as fontes só depois da rampa terminar (guarda a posição para retomar).
      this.stopTimer = setTimeout(() => {
        this.stopTimer = null;
        if (this.target === 0) this.stopVoices();
      }, (this.rampSeconds + 0.15) * 1000);
    }
  }

  private stopVoices() {
    this.track?.stop(this.rewindOnStop);
    this.rewindOnStop = false;
  }
}
