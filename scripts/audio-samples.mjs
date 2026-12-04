// Amostras reais de áudio para comparar ANTES × DEPOIS das melhorias de dez/2026 (gasta centavos na Venice).
//
// Uso (na raiz do projeto, com saldo na Venice):
//   node --env-file=.env.local --experimental-strip-types scripts/audio-samples.mjs ~/Desktop/amostras-audio          # mostra o custo e sai
//   node --env-file=.env.local --experimental-strip-types scripts/audio-samples.mjs ~/Desktop/amostras-audio --yes    # gera (≈ US$ 0,03)
//   ... --yes --music        # também 2 músicas de cena (sonilo 30 s + efeitos 22 s: ≈ US$ 0,14 a mais)
//   ... --yes --music=all    # também elevenlabs-music 30 s (≈ US$ 0,69 a mais)
// Para testar o script sem gastar: rode `node scripts/mock-venice.mjs` e passe VENICE_BASE_URL=http://127.0.0.1:4555/api/v1.
//
// A pasta precisa ficar FORA do repositório. Saem arquivos numerados para ouvir em pares:
//   01/02/03/04 falas das personagens (robotizado × suave)   05/06/07 sons íntimos (cansaço × prazer)
//   08/09 pausas entre parágrafos (seca × controlada)         10+ música da cena (opcional)
// A montagem "depois" usa o MESMO código da produção (lib/audio/pcm.ts e lib/audio/mp3-encode.ts).
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, relative, isAbsolute } from "node:path";

const args = process.argv.slice(2);
const dir = args.find((a) => !a.startsWith("--"));
const yes = args.includes("--yes");
const musicArg = args.find((a) => a.startsWith("--music"));
const music = musicArg ? (musicArg === "--music=all" ? "all" : "basic") : null;
const ROOT = resolve(new URL("..", import.meta.url).pathname);

if (!dir) {
  console.error("Informe a pasta de saída (fora do repositório). Ex.: ~/Desktop/amostras-audio");
  process.exit(1);
}
const out = resolve(dir);
const rel = relative(ROOT, out);
if (!rel.startsWith("..") && !isAbsolute(rel)) {
  console.error("A pasta de saída precisa ficar FORA do repositório (os MP3 não vão para o git).");
  process.exit(1);
}
if (!process.env.VENICE_API_KEY) {
  console.error("VENICE_API_KEY não configurada (use --env-file=.env.local).");
  process.exit(1);
}

let pcm, mp3;
try {
  pcm = await import("../lib/audio/pcm.ts");
  mp3 = await import("../lib/audio/mp3-encode.ts");
} catch {
  console.error("Rode com: node --env-file=.env.local --experimental-strip-types scripts/audio-samples.mjs <pasta>");
  process.exit(1);
}

const BASE = process.env.VENICE_BASE_URL || "https://api.venice.ai/api/v1";
const MODEL = "tts-xai-v1";
const NARRADOR = "ara";
const ELA = "carina";
const ELE = "kepler";

// --- O que vai ser pedido ---------------------------------------------------------------------
// Trecho real (o-voo-das-anavilhanas) no formato ANTIGO (como o plano de nov/2026 mandava) e no NOVO.
const falasAntes = [
  [NARRADOR, "O vento mudou de direção. Davi olhou para o céu roxo."],
  [ELE, "Aquilo vem pra cá"],
  [NARRADOR, "disse ele. [pause]"],
  [ELA, "Quanto tempo? [pause]"],
  [ELE, "Menos do que eu queria. [pause]"],
  [ELA, "E o meu voo pra São Paulo?"],
];
const falasDepois = (style) => [
  [NARRADOR, "O vento mudou de direção. Davi olhou para o céu roxo.", 0.28],
  [ELE, style("Aquilo vem pra cá."), 0.28],
  [NARRADOR, "disse ele.", 0.55],
  [ELA, style("Quanto tempo?"), 0.55],
  [ELE, style("Menos do que eu queria."), 0.55],
  [ELA, style("E o meu voo pra São Paulo?"), 0],
];
const soft = (t) => `<soft>${t}</soft>`;
const plain = (t) => t;

const efeitosAntes = [
  [ELA, "[sigh]"],
  [ELE, "[breath]"],
  [ELA, "[exhale]"],
  [ELA, "[moan]"],
];
const efeitosLeveMedia = [
  [ELA, "<soft>[breath] Ah…</soft>", 0.5],
  [ELE, "<soft>Hum… [breath]</soft>", 0.5],
  [ELA, "<soft>[sigh] Hum…</soft>", 0.5],
  [ELA, "<soft>Hum… [moan]</soft>", 0.5],
  [ELA, "<soft>Mmm… [moan]</soft>", 0.5],
  [ELA, "<soft>[moan] Não para.</soft>", 0],
];
const efeitosIntensa = [
  [ELA, "[moan] Ah… [moan]", 0.5],
  [ELE, "Ah… [moan] Hum…", 0.5],
  [ELA, "[moan] Não para.", 0],
];
const paragrafos = [
  "O bangalô número quatro cheirava a madeira molhada e fumaça de brasa.",
  "Bruna parou na soleira, os sapatos de salto afundados na lama, e riu de si mesma.",
  "Lá fora, o rio seguia escuro e largo, indiferente à tempestade.",
];

const ttsChars = [
  ...falasAntes.map(([, t]) => t),
  ...falasDepois(soft).map(([, t]) => t),
  ...falasDepois(soft).filter(([v]) => v !== NARRADOR).map(([, t]) => t), // variante com speed
  ...falasDepois(plain).filter(([v]) => v !== NARRADOR).map(([, t]) => t),
  ...efeitosAntes.map(([, t]) => t),
  ...efeitosLeveMedia.map(([, t]) => t),
  ...efeitosIntensa.map(([, t]) => t),
  ...paragrafos.map((p) => `${p} [pause]`),
  ...paragrafos,
].join("").length;
const ttsUsd = (ttsChars / 1_000_000) * 18.75;
const musicPlan = music
  ? [
      { model: "sonilo-v1-1-music", seconds: 30, usd: 30 * 0.002875, file: "10-musica-sonilo-30s" },
      { model: "elevenlabs-sound-effects-v2", seconds: 22, usd: 22 * 0.0023, file: "11-musica-efeitos-22s" },
      ...(music === "all" ? [{ model: "elevenlabs-music", seconds: 30, usd: 0.69, file: "12-musica-elevenlabs-30s" }] : []),
    ]
  : [];
const total = ttsUsd + musicPlan.reduce((n, m) => n + m.usd, 0);
console.log(`Venice: ${BASE.includes("api.venice.ai") ? "REAL" : BASE}`);
console.log(`TTS: ${ttsChars} caracteres (≈ US$ ${ttsUsd.toFixed(3)})${musicPlan.map((m) => ` + ${m.model} ${m.seconds}s (≈ US$ ${m.usd.toFixed(3)})`).join("")}`);
console.log(`Total estimado: ≈ US$ ${total.toFixed(2)}`);
if (!yes) {
  console.log("Nada foi gerado. Rode de novo com --yes para gerar.");
  process.exit(0);
}
mkdirSync(out, { recursive: true });

// --- Venice ----------------------------------------------------------------------------------
async function venice(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.VENICE_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Venice ${res.status} em ${path}: ${(await res.text()).slice(0, 200)}`);
  return res;
}
async function speak(voice, input, format, speed) {
  const body = { model: MODEL, input, voice, response_format: format, language: "pt-BR" };
  if (speed) body.speed = speed;
  return new Uint8Array(await (await venice("/audio/speech", body)).arrayBuffer());
}

/** ANTES: pedidos em MP3 colados (como o concatMp3: a pausa é o que vier embutido em cada pedaço). */
async function before(name, items) {
  const parts = [];
  for (const [voice, text] of items) parts.push(await speak(voice, text, "mp3"));
  writeFileSync(`${out}/${name}.mp3`, Buffer.concat(parts));
  console.log(`ok ${name}.mp3`);
}
/** DEPOIS: pedidos em WAV, aparados, com a pausa do plano entre eles, codificados em MP3 (código de produção). */
async function after(name, items, speedFor) {
  const pieces = [];
  for (const [voice, text] of items) pieces.push(pcm.parseWav(await speak(voice, text, "wav", speedFor?.(voice))));
  const assembled = pcm.assembleNarration(pieces, items.map((i) => i[2] ?? 0));
  writeFileSync(`${out}/${name}.mp3`, mp3.encodeMp3(assembled));
  const gaps = assembled.timings.slice(1).map((t, i) => (t.start - assembled.timings[i].end).toFixed(2));
  console.log(`ok ${name}.mp3 (pausas entre pedaços: ${gaps.join(" ")} s)`);
}

await before("01-falas-antes", falasAntes);
await after("02-falas-depois", falasDepois(soft));
await after("03-falas-depois-speed-0.92", falasDepois(soft), (v) => (v === NARRADOR ? undefined : 0.92));
await after("04-falas-depois-sem-soft", falasDepois(plain));
await before("05-efeitos-antes", efeitosAntes);
await after("06-efeitos-depois-leve-media", efeitosLeveMedia);
await after("07-efeitos-depois-intensa", efeitosIntensa);
await before("08-pausas-antes", paragrafos.map((p, i) => [NARRADOR, i < paragrafos.length - 1 ? `${p} [pause]` : p]));
await after("09-pausas-depois", paragrafos.map((p, i) => [NARRADOR, p, i < paragrafos.length - 1 ? 0.55 : 0]));

// --- Música da cena (opcional) ----------------------------------------------------------------
const MUSIC_PROMPT =
  "Instrumental only: no vocals, no singing, no lyrics, no humming, no spoken words, no moaning or human sounds. " +
  "Soft background music for an intimate love scene between two adults: warm, sensual and romantic, intimate and slow. " +
  "Slow tempo (60-75 BPM), low and even dynamics, no drums or only very soft brushes, no sudden changes, no drops. " +
  "Soft piano, warm pads, gentle strings or nylon guitar. Mixed to sit quietly under a spoken narration; smooth fade-in start " +
  "and an ending that loops back naturally. Subtle local color: a rainy night in a wooden bungalow by the Amazon river.";
for (const m of musicPlan) {
  const body = { model: m.model, prompt: MUSIC_PROMPT.slice(0, m.model === "elevenlabs-sound-effects-v2" ? 450 : 4000), duration_seconds: m.seconds };
  if (m.model === "elevenlabs-music") body.force_instrumental = true;
  if (m.model === "elevenlabs-sound-effects-v2") body.loop = true;
  const { queue_id } = await (await venice("/audio/queue", body)).json();
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const res = await venice("/audio/retrieve", { model: m.model, queue_id });
    const type = res.headers.get("content-type") ?? "";
    if (type.includes("application/json")) {
      const json = await res.json();
      if (/fail|error/i.test(json.status ?? "")) throw new Error(`Música falhou: ${json.error ?? json.status}`);
      continue;
    }
    const ext = /mp4|m4a|aac/.test(type) ? "m4a" : /wav/.test(type) ? "wav" : /flac/.test(type) ? "flac" : "mp3";
    writeFileSync(`${out}/${m.file}.${ext}`, Buffer.from(await res.arrayBuffer()));
    await venice("/audio/complete", { model: m.model, queue_id }).catch(() => {});
    console.log(`ok ${m.file}.${ext}`);
    break;
  }
}
console.log(`Pronto: ${out}`);
