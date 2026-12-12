// Mock local da API da Venice para testar a geração sem gastar créditos.
// Uso: node scripts/mock-venice.mjs  (porta 4555)
// e no .env.local: VENICE_API_KEY=mock  VENICE_BASE_URL=http://127.0.0.1:4555/api/v1
import { readFileSync } from "node:fs";
import { createServer } from "node:http";

// Amostra REAL de GET /models?type=inpaint (dez/2026, só os campos usados): o "Editar imagem" lista daqui.
const INPAINT_MODELS = JSON.parse(readFileSync(new URL("./fixtures/venice-inpaint-models.json", import.meta.url), "utf8"));

const PORT = Number(process.env.MOCK_VENICE_PORT || 4555);
// WEBP 1x1 válido.
const WEBP = "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=";
const MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, ...new Array(400).fill(0)]);
const polls = new Map();
// Análise do ambiente por trecho: quantos trechos devolver e se a resposta vem inválida (muda em /__mock/ambient).
// Fila de áudio: quais pedidos (por ordem de chegada) devem falhar, e quais queue_id já foram marcados.
const audioCfg = { failAt: [], seen: 0 };
const failedQueues = new Set();
const ambientCfg = { segments: Number(process.env.MOCK_VENICE_AMBIENT_SEGMENTS || 3), fail: process.env.MOCK_VENICE_AMBIENT_FAIL === "1" };

// WAV de "voz" falsa (como o xAI com response_format "wav": 16 bits, mono, 24 kHz): sobra de silêncio no
// começo e no fim (como o modelo real), tom com duração proporcional ao texto e silêncio para cada
// [pause] (0,9 s) / [long-pause] (1,2 s). Serve para provar a montagem (aparar, pausas, marcação da cena).
function fakeSpeechWav(input) {
  const SR = 24000;
  const parts = [{ silence: 0.25 }];
  for (const piece of input.split(/(\[long-pause\]|\[pause\])/)) {
    if (piece === "[pause]") parts.push({ silence: 0.9 });
    else if (piece === "[long-pause]") parts.push({ silence: 1.2 });
    else {
      const spoken = piece.replace(/<\/?[a-z-]+>|\[[a-z-]+\]/g, "").trim();
      if (spoken) parts.push({ tone: Math.max(0.4, spoken.length / 15) });
      else if (/\[(breath|sigh|moan|inhale|exhale)\]/.test(piece)) parts.push({ tone: 0.6 });
    }
  }
  parts.push({ silence: 0.45 });
  const total = Math.round(parts.reduce((n, p) => n + (p.tone ?? p.silence) * SR, 0));
  const out = Buffer.alloc(44 + total * 2);
  out.write("RIFF", 0);
  out.writeUInt32LE(36 + total * 2, 4);
  out.write("WAVEfmt ", 8);
  out.writeUInt32LE(16, 16);
  out.writeUInt16LE(1, 20);
  out.writeUInt16LE(1, 22);
  out.writeUInt32LE(SR, 24);
  out.writeUInt32LE(SR * 2, 28);
  out.writeUInt16LE(2, 32);
  out.writeUInt16LE(16, 34);
  out.write("data", 36);
  out.writeUInt32LE(total * 2, 40);
  let at = 44;
  let phase = 0;
  for (const p of parts) {
    const n = Math.round((p.tone ?? p.silence) * SR);
    for (let i = 0; i < n; i++, at += 2) {
      const v = p.tone ? Math.round(7000 * Math.sin(phase)) : Math.round((Math.random() * 2 - 1) * 4); // ruído ~ -78 dB
      phase += (2 * Math.PI * 180) / SR;
      out.writeInt16LE(v, at);
    }
  }
  return out;
}
// PNG 1x1 válido: corpo BINÁRIO de /image/edit e /image/multi-edit (a Venice devolve a imagem, não JSON).
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
// Imagem borrada (como a Venice com Safe Venice): cabeçalho x-venice-is-blurred: true.
// MOCK_VENICE_BLUR="intimate:1,avatar:1,scene:1,edit:1" → a 1ª imagem íntima gerada do zero (safe_mode false), o 1º avatar,
// a 1ª cena e a 1ª imagem de /image/edit ou /image/multi-edit (Qwen) vêm borrados.
// "edit422:N" → as N primeiras chamadas de edição respondem 422 (recusa de política).
// Por MODELO (geração e edição): "blur@<modelo>:N" (borrada), "block@<modelo>:N" (200 com x-venice-is-content-violation:
// true, imagem tarjada), "refuse@<modelo>:N" (422) e "error@<modelo>:N" (500). Ex.: "blur@seedream-v5-5-edit:1" faz a
// 1ª edição no Seedream vir borrada e a imagem cair no qwen-image-3-pro-edit.
// Use 99 para "sempre". Vazio = nunca. Dá para trocar em tempo de execução: POST /__mock/blur com {"spec":"scene:2"}.
const parseBlur = (spec) =>
  Object.fromEntries(
    (spec || "")
      .split(",")
      .map((p) => p.trim().split(":"))
      .filter(([k]) => k)
      .map(([k, n]) => [k, Number(n || 1)]),
  );
let blurLeft = parseBlur(process.env.MOCK_VENICE_BLUR);
let translateMismatch = process.env.MOCK_VENICE_TRANSLATE_MISMATCH ?? "";
/** Consome 1 da regra `key` (se houver) e diz se ela vale para esta chamada. */
const take = (key) => {
  if ((blurLeft[key] ?? 0) <= 0) return false;
  blurLeft[key]--;
  return true;
};
/** Simulação por modelo: "error" (500), "refuse" (422), "block" (violação) ou "blur"; null = normal. */
function modelOutcome(model) {
  for (const k of ["error", "refuse", "block", "blur"]) if (take(`${k}@${model}`)) return k;
  return null;
}
// Limite de requisições do TTS (como a Venice: janela de 60 s, 429 + cabeçalhos x-ratelimit-*).
// MOCK_VENICE_TTS_RPM=10 node scripts/mock-venice.mjs  → 10 pedidos por minuto. 0/vazio = sem limite.
const TTS_RPM = Number(process.env.MOCK_VENICE_TTS_RPM || 0);
const ttsWindow = { start: 0, used: 0 };
function ttsRateHeaders() {
  const now = Date.now();
  if (now >= ttsWindow.start + 60_000) Object.assign(ttsWindow, { start: now, used: 0 });
  const allowed = ttsWindow.used < TTS_RPM;
  if (allowed) ttsWindow.used++;
  const headers = {
    "x-ratelimit-limit-requests": String(TTS_RPM),
    "x-ratelimit-remaining-requests": String(TTS_RPM - ttsWindow.used),
    "x-ratelimit-reset-requests": String(ttsWindow.start + 60_000),
  };
  return { allowed, headers };
}
// Mesmas listas de lib/ai/voices.ts (a Venice recusa voz de outro modelo).
const MINIMAX_VOICES = ["CalmWoman", "CasualGuy", "DeepVoiceMan", "DeterminedMan", "ElegantMan", "ExuberantGirl", "FriendlyPerson", "ImposingManner", "InspirationalGirl", "LivelyGirl", "LovelyGirl", "PatientMan", "SweetGirl", "WiseWoman", "YoungKnight"];
const ELEVENLABS_VOICES = ["Alice", "Aria", "Bill", "Brian", "Callum", "Charlie", "Charlotte", "Chris", "Daniel", "Eric", "George", "Jessica", "Laura", "Liam", "Lily", "Matilda", "Rachel", "River", "Roger", "Sarah", "Will"];
const GEMINI_VOICES = ["Achernar", "Achird", "Algenib", "Algieba", "Alnilam", "Aoede", "Autonoe", "Callirrhoe", "Charon", "Despina", "Enceladus", "Erinome", "Fenrir", "Gacrux", "Iapetus", "Kore", "Laomedeia", "Leda", "Orus", "Puck", "Pulcherrima", "Rasalgethi", "Sadachbia", "Sadaltager", "Schedar", "Sulafat", "Umbriel", "Vindemiatrix", "Zephyr", "Zubenelgenubi"];
const XAI_VOICES = ["altair", "ara", "atlas", "carina", "castor", "celeste", "cosmo", "eve", "helios", "helix", "iris", "kepler", "leo", "lumen", "luna", "lux", "naksh", "orion", "perseus", "rex", "rigel", "sal", "sirius", "ursa", "zagan", "zenith"];

const lorem = (n, seed) =>
  Array.from({ length: n }, (_, i) =>
    i % 5 === 4
      ? i % 10 === 4
        ? `— Você também sente isso? — perguntou Clara, a voz baixa. ${seed}`
        : `— Sinto — disse Luísa. — E você? ${seed}`
      : i % 5 === 3
      ? `— Não sei dizer. ${seed}`
      : `A noite seguia lenta e cada gesto dizia mais do que as palavras. ${seed} Havia uma pergunta suspensa no ar, e ninguém tinha pressa de respondê-la.`,
  ).join("\n\n");

// Elenco existente: o prompt traz linhas `- slug="helena" · Helena · 34 anos ...`.
function existingCast(prompt) {
  return [...prompt.matchAll(/- slug="([a-z0-9-]+)" · ([^·\n]+) · (\d+) anos/g)].map((m) => ({
    name: m[2].trim(),
    age: Number(m[3]),
    description: "Volta nesta história, fiel ao que já viveu.",
    visual: (prompt.match(new RegExp(`slug="${m[1]}"[\\s\\S]*?Aparência \\(copie em "visual"\\): ([^\\n]+)`))?.[1] ?? "adult").trim(),
    existing_slug: m[1],
  }));
}

function bible(parts, prompt = "") {
  const cast = existingCast(prompt);
  // Ponto de vista: o prompt de 1ª pessoa traz "Quem conta a história é X" (escolhida) ou pede "narrator" à IA.
  const first = prompt.includes("Ponto de vista: PRIMEIRA PESSOA");
  const anonymous = prompt.includes("CONTO ANÔNIMO ENVIADO");
  const forced = prompt.match(/Quem conta a história é ([^,\n]+?), uma das personagens/)?.[1];
  return {
    narrator: first ? (forced ?? cast[0]?.name ?? "Clara") : "",
    signature: anonymous ? { name: "Sidney", city: "Paraty" } : { name: "", city: "" },
    title: "Maré de Paraty",
    subtitle: "Dez anos depois, um casamento em Paraty reacende o que ninguém esqueceu.",
    synopsis: "Clara e Luísa terminaram sem explicação. Agora, madrinhas do mesmo casamento, dividem uma pousada e um fim de semana inteiro.",
    tags: ["safico", "reencontro", "media"],
    setting: "Paraty, RJ, verão de 2026",
    tone: "Terceira pessoa, íntimo, sensorial",
    art_direction: "sea-mist greens, weathered colonial whitewash, terracotta, deep teal, bright salty midday light",
    characters: [
      ...cast,
      ...(cast.length >= 2
        ? [{ name: "Paula", age: 30, description: "Dona da pousada, curiosa e discreta.", visual: "woman, 30, brown bob haircut, apron, warm smile", existing_slug: null }]
        : [
            { name: "Clara", age: 32, description: "Arquiteta contida, ainda magoada.", visual: "woman, early 30s, dark wavy hair, olive skin, linen dress", existing_slug: null },
            { name: "Luísa", age: /idade19/.test(prompt) ? 19 : 31, description: "Fotógrafa expansiva que foi embora sem avisar.", visual: "woman, early 30s, short copper hair, freckles, white shirt", existing_slug: null },
          ]),
    ],
    cover_brief: "Two adult women on a colonial cobblestone street in Paraty at dusk, foreheads almost touching, warm lanterns.",
    cover_alt: "Duas mulheres quase se tocando numa rua de pedras de Paraty ao entardecer.",
    parts: Array.from({ length: parts }, (_, i) => ({ number: i + 1, outline: `Roteiro da parte ${i + 1}: algo acontece e a tensão cresce.` })),
  };
}

function json(res, body, status = 200) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

createServer(async (req, res) => {
  let raw = "";
  for await (const chunk of req) raw += chunk;
  const body = raw ? JSON.parse(raw) : {};
  const path = req.url.replace(/^\/api\/v1/, "");
  console.log(req.method, path, body.model ?? body.modelId ?? "");

  // Controle do mock nos testes (fora da API da Venice): troca o que vem borrado/recusado.
  if (path === "/__mock/ambient") {
    if (typeof body.segments === "number") ambientCfg.segments = body.segments;
    if (typeof body.fail === "boolean") ambientCfg.fail = body.fail;
    return json(res, { ok: true, ...ambientCfg });
  }
  if (path === "/__mock/audio") {
    // Falha de uma faixa da fila de áudio: `failQueue: [2]` faz o 2º pedido a /audio/queue (contando a partir desta chamada)
    // responder FAILED ao ser consultado (a fila morre; só enfileirando de novo). `failQueue: []` desliga.
    if (Array.isArray(body.failQueue)) {
      audioCfg.failAt = body.failQueue.map(Number);
      audioCfg.seen = 0;
    }
    return json(res, { ok: true, ...audioCfg });
  }
  if (path === "/__mock/translate") {
    // Troca em tempo de teste o erro de contagem da tradução: "" (certo), "1" (só a 1ª tentativa de cada trecho) ou "always".
    translateMismatch = String(body.mismatch ?? "");
    return json(res, { ok: true, translateMismatch });
  }
  if (path === "/__mock/blur") {
    blurLeft = parseBlur(body.spec);
    return json(res, { ok: true, blurLeft });
  }

  if (req.method === "GET" && path.startsWith("/models")) {
    // Listagem de modelos de edição (GET /models?type=inpaint) para a escolha de modelo do "Editar imagem": amostra real.
    return json(res, INPAINT_MODELS);
  }
  if (path === "/chat/completions") {
    const prompt = body.messages.map((m) => m.content).join("\n");
    const isBible = prompt.includes("Crie a bíblia");
    if (prompt.includes("narradora do Prazer Guiado")) {
      // Falas do Prazer Guiado: as quantidades pedidas ("EXATAMENTE N"), com as marcas de voz do xAI.
      const counts = [...prompt.matchAll(/EXATAMENTE (\d+)/g)].map((m) => Number(m[1]));
      const level = prompt.includes("Nível 2 (explícito)") ? 2 : 1;
      const make = (n, label) => Array.from({ length: n }, (_, i) => `${label} ${i + 1}, nível ${level}. [breath] Devagar… [pause] assim mesmo.`);
      const content = prompt.includes("falas GERAIS")
        ? {
            intros: make(counts[0] ?? 8, "Introdução"),
            transitions: make(counts[1] ?? 3, "Transição"),
            finals: make(counts[2] ?? 3, "Final"),
            toys: Object.fromEntries(["vibrador", "sugador", "vibrador_casal", "anel_peniano"].map((t) => [t, make(counts[3] ?? 2, `Brinquedo ${t}`)])),
          }
        : { instructions: make(counts[0] ?? 3, "Instrução"), encouragements: make(counts[1] ?? 6, "Incentivo") };
      console.log(`  prazer guiado: falas ${prompt.includes("falas GERAIS") ? "gerais" : "do ato"} (nível ${level})`);
      return json(res, { choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], cost: { usd: 0.003 } });
    }
    if (prompt.includes("Traduza os parágrafos numerados abaixo")) {
      // Tradução do texto: devolve cada parágrafo prefixado pelo idioma de destino (mesma contagem). Com
      // MOCK_VENICE_TRANSLATE_MISMATCH=1, a 1ª tentativa de cada trecho vem com um parágrafo a menos (prova o "tenta de novo");
      // com =always, vem sempre errada (prova a falha com mensagem clara).
      const items = [...prompt.split("\nParágrafos:\n")[1].matchAll(/^\[(\d+)\] (.*)$/gm)].map((m) => m[2]);
      const to = prompt.match(/de .+? para (.+?)\. Este é o trecho/)?.[1] ?? "?";
      const retry = prompt.includes("na tentativa anterior você devolveu");
      const mode = translateMismatch;
      const broken = mode === "always" || (mode === "1" && !retry);
      const out = items.map((t) => `[${to}] ${t}`);
      console.log(`  tradução: ${items.length} parágrafos → ${to}${broken ? " (contagem errada de propósito)" : ""}`);
      return json(res, { choices: [{ message: { content: JSON.stringify({ paragraphs: broken ? out.slice(0, -1) : out }) }, finish_reason: "stop" }], cost: { usd: 0.004 } });
    }
    if (prompt.includes("Traduza cada campo abaixo")) {
      const to = prompt.match(/de .+? para (.+?)\. Devolva JSON/)?.[1] ?? "?";
      const fields = Object.fromEntries([...prompt.split("\n\n").pop().matchAll(/^([a-z_]+): (".*")$/gm)].map((m) => [m[1], JSON.parse(m[2])]));
      const out = Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v ? `[${to}] ${v}` : ""]));
      console.log(`  tradução de campos: ${Object.keys(out).join(",")} → ${to}`);
      return json(res, { choices: [{ message: { content: JSON.stringify(out) }, finish_reason: "stop" }], cost: { usd: 0.001 } });
    }
    if (prompt.includes("Ache a PRINCIPAL cena de sexo")) {
      // Análise da cena íntima: cena começando em ~55% do texto (até 8 parágrafos depois), com efeitos das
      // duas primeiras personagens e os momentos que viram imagem (1 ou 2). MOCK_VENICE_SCENE_LEN muda o tamanho da cena (padrão 8).
      const total = [...prompt.matchAll(/^\[(\d+)\] /gm)].length;
      const names = [...(prompt.match(/^Personagens: (.+)\.$/m)?.[1] ?? "").matchAll(/([^,(]+) \(\d+ anos\)/g)].map((m) => m[1].trim());
      const start = Math.floor(total * 0.55);
      const end = Math.min(total - 1, start + Number(process.env.MOCK_VENICE_SCENE_LEN || 8));
      const moan = prompt.includes('"moan" (gemido');
      // Sempre devolve gemido pleno entre os sons (mesmo na leve/média) para provar que o servidor troca por
      // gemido suave; "exhale" (formato antigo) vira respiração.
      const sounds = moan ? ["breath", "sigh", "moan", "moan_soft", "exhale"] : ["breath", "sigh", "moan", "moan_soft", "exhale"];
      const effects = Array.from({ length: 6 }, (_, i) => ({ paragraph: start + i, character: names[i % 2] ?? "narrador", sound: sounds[i % sounds.length] }));
      // "moments": 1 na leve; 1 por ato na média/intensa com atos; 2 na intensa sem atos ("EXATAMENTE 2 momentos").
      const two = prompt.includes("EXATAMENTE 2 momentos");
      const third = Math.max(1, Math.floor((end - start) / 3));
      // Atos da história (lista "- id: rótulo" do prompt): cada momento diz qual ato mostra (o 1º e o 2º/3º da lista).
      const actIds = [...(prompt.split("Atos da história, em ordem:")[1]?.split("Poses recomendadas")[0] ?? "").matchAll(/^- ([a-z_0-9]+): /gm)].map((m) => m[1]);
      // Uma imagem por ato (média/intensa com atos, desde dez/2026): "EXATAMENTE N momentos, UM POR ATO".
      const perAct = Number(prompt.match(/EXATAMENTE (\d+) momentos, UM POR ATO/)?.[1] ?? 0);
      const step = perAct ? Math.max(1, Math.floor((end - start) / (perAct + 1))) : 0;
      const moments = perAct
        ? Array.from({ length: perAct }, (_, k) => ({
            paragraph: Math.min(end, start + step * (k + 1)),
            image_prompt: `Two adult women embraced on white sheets, candlelight, tender moment ${k + 1}`,
            mood_light: "late night, low amber lamp glow, warm rose shadows",
            act: actIds[k] ?? "",
          }))
        : two
        ? [
            { paragraph: start + third, image_prompt: "Two adult women kissing slowly on a bed, bare shoulders, hands in each other's hair, candlelight", act: actIds[1] ?? "" },
            { paragraph: start + 2 * third, image_prompt: "Two nude adult women entwined on white sheets, one lying over the other, foreheads touching, candlelight", act: actIds[2] ?? "" },
          ]
        : [{ paragraph: start, image_prompt: "Two adult women embracing in bed under a window, bare shoulders, white sheets, candlelight", act: actIds[0] ?? "" }];
      const content = {
        has_scene: total > 4,
        start_paragraph: start,
        end_paragraph: end,
        participants: names.slice(0, 2),
        moments,
        effects,
      };
      return json(res, { choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }], cost: { usd: 0.003 } });
    }
    if (prompt.includes("Divida o texto em trechos de som ambiente")) {
      // Análise do ambiente por trecho: MOCK_VENICE_AMBIENT_SEGMENTS (ou POST /__mock/ambient) trechos (padrão 3: bar → rua → quarto), espaçados
      // por igual, com um deles colado no seguinte para provar a fusão do servidor. MOCK_VENICE_AMBIENT_FAIL=1 devolve
      // uma resposta sem trechos (prova o plano de 1 trecho com o prompt antigo).
      const total = [...prompt.matchAll(/^\[(\d+)\] /gm)].length;
      if (ambientCfg.fail) {
        console.log("  análise do ambiente: resposta inválida (MOCK_VENICE_AMBIENT_FAIL)");
        return json(res, { choices: [{ message: { content: "não sei" }, finish_reason: "stop" }], cost: { usd: 0.002 } });
      }
      const places = [
        ["Bar", "busy bar interior at night, low murmur of a distant crowd, soft jazz-free room tone, ice machine hum"],
        ["Rua à noite", "quiet city street at night, light rain on pavement, distant traffic, steady wind"],
        ["Quarto", "calm bedroom at night, soft air conditioner hum, rain outside the window, no voices"],
        ["Praia", "waves rolling on a quiet beach at night, steady sea breeze"],
        ["Varanda", "balcony in a warm night, crickets, faint distant traffic"],
      ];
      const n = Math.max(1, Math.min(places.length, ambientCfg.segments));
      const segments = Array.from({ length: n }, (_, k) => ({ start_paragraph: Math.floor((total * k) / n), label: places[k][0], prompt: places[k][1] }));
      // Um trecho minúsculo logo depois do 1º (o servidor funde no vizinho maior).
      if (n >= 3) segments.splice(1, 0, { start_paragraph: segments[1].start_paragraph - 1, label: "Corredor", prompt: "short corridor room tone" });
      console.log(`  análise do ambiente: ${segments.length} trechos em ${total} parágrafos`);
      return json(res, { choices: [{ message: { content: JSON.stringify({ segments }) }, finish_reason: "stop" }], cost: { usd: 0.004 } });
    }
    const listen = prompt.match(/devolva EXATAMENTE (\d+) momentos em "moments".*?parágrafo-alvo: ([\d, ]+)\./s);
    if (listen) {
      // Momentos das imagens do modo ouvir: um por parágrafo-alvo (com um desvio de ±1 para provar o ajuste do
      // servidor); "intimate" dentro da cena principal quando o prompt a informa (média/intensa), senão "scene".
      const targets = listen[2].split(",").map((n) => Number(n.trim())).filter(Number.isFinite);
      const range = prompt.match(/A cena íntima principal vai dos parágrafos (\d+) a (\d+)/);
      const [from, to] = range ? [Number(range[1]), Number(range[2])] : [1, 0];
      const wide = process.env.MOCK_VENICE_LISTEN_ALL_INTIMATE === "1"; // força "intimate" em tudo (prova a conversão)
      const moments = targets.map((t, i) => {
        const paragraph = Math.max(0, t + (i % 3 === 1 ? 1 : 0));
        const intimate = wide || (paragraph >= from && paragraph <= to);
        return {
          paragraph,
          kind: intimate ? "intimate" : "scene",
          prompt: intimate
            ? `Two adult women entwined in bed, bare shoulders, candlelight, tender kiss, moment ${i + 1}`
            : `Two adult women walking together by the sea at dusk, laughing, moment ${i + 1}`,
          characters: [],
          outfit: intimate ? "" : "a light summer dress and sandals",
          place: intimate ? "a bedroom at night, candlelight" : "a seaside promenade at dusk, golden light",
          mood_light: intimate ? "late night, low amber lamp glow, warm rose shadows" : "late afternoon, golden low sun, warm ochres",
        };
      });
      console.log(`  momentos do modo ouvir: alvos=${targets.join(",")} cena=${range ? `${from}-${to}` : "nenhuma"}`);
      return json(res, { choices: [{ message: { content: JSON.stringify({ moments }) }, finish_reason: "stop" }], cost: { usd: 0.006 } });
    }
    if (prompt.includes("identificar quem diz cada fala")) {
      // Resolução de falantes ambíguos: devolve a primeira personagem para todas as falas pedidas.
      const first = prompt.match(/Personagens possíveis: ([^,.]+)/)?.[1]?.trim() ?? "narrador";
      const assignments = [...prompt.matchAll(/^#(\d+)$/gm)].map((m) => ({ id: Number(m[1]), speaker: first }));
      return json(res, { choices: [{ message: { content: JSON.stringify({ assignments }) }, finish_reason: "stop" }], cost: { usd: 0.0005 } });
    }
    // Histórias completas: a bíblia traz o roteiro em partes; cada parte vira um trecho do texto único.
    const parts = Number(prompt.match(/Número de partes do roteiro: (\d+)/)?.[1] ?? 1);
    const n = prompt.includes("Escreva a história inteira") ? "única" : (prompt.match(/Escreva a parte (\d+) de/)?.[1] ?? "1");
    const content = isBible
      ? bible(parts, prompt)
      : {
          // Tamanho pedido no prompt ("com X a Y palavras"): ~22 palavras por parágrafo do lorem.
          body: (() => {
            const target = Number(prompt.match(/com (\d+) a \d+ palavras/)?.[1] ?? 400);
            const paras = Math.max(8, Math.ceil(target / 22));
            return lorem(paras - 6, `(parte ${n})`) + "\n\n---\n\n" + lorem(6, "Depois da troca de cena.");
          })(),
          summary: `Resumo da parte ${n}.`,
          image_prompt: "Two adult women laughing at a seaside bar at night",
          // Quem aparece, roupa e lugar da passagem (a 1ª personagem da bíblia, para provar o filtro de elenco).
          image_cast: [prompt.match(/"name": "([^"]+)"/)?.[1] ?? ""].filter(Boolean),
          image_outfit: `${prompt.match(/"name": "([^"]+)"/)?.[1] ?? "She"} in an elegant black evening dress and heels`,
          image_place: "rainy street outside a seaside bar at night, neon reflections on the wet pavement",
          image_props: "a half-empty glass of cachaça, a wet umbrella, neon sign reflections",
          image_mood_light: "rainy night, cold blues with a single amber neon glow",
          ambient_prompt: "waves on a quiet beach at night, distant samba",
        };
    return json(res, { choices: [{ message: { content: "```json\n" + JSON.stringify(content) + "\n```" }, finish_reason: "stop" }], cost: { usd: 0.004 } });
  }
  if (path === "/image/generate") {
    const forced = modelOutcome(body.model);
    if (forced === "error") return json(res, { error: "mock: erro interno" }, 500);
    if (forced === "refuse") return json(res, { error: "content policy", credits_refunded: true }, 422);
    if (forced) {
      console.log(`  image model=${body.model} ${forced} (simulado) resolution=${body.resolution ?? "-"}`);
      res.writeHead(200, { "content-type": "application/json", "x-venice-is-blurred": String(forced === "blur"), "x-venice-is-content-violation": String(forced === "block") });
      return res.end(JSON.stringify({ id: "img", images: [WEBP] }));
    }
    // Cenas usam safe_mode false, como as íntimas: distingue pelo prompt (sceneImagePrompt).
    const isScenePrompt = /editorial illustration for a romance story/i.test(body.prompt ?? "");
    // Avatares e capas também usam safe_mode false (Seedream, dez/2026): distingue pelo prompt antes do safe_mode.
    const isAvatarPrompt = /profile portrait/i.test(body.prompt ?? "");
    const isCoverPrompt = /vertical book cover illustration/i.test(body.prompt ?? "");
    const kind = isScenePrompt ? "scene" : isAvatarPrompt ? "avatar" : isCoverPrompt ? "other" : body.safe_mode === false ? "intimate" : "other";
    let blurred = (blurLeft[kind] ?? 0) > 0;
    if (blurred) blurLeft[kind]--;
    if (kind === "scene" && blurLeft.sceneok !== undefined) {
      blurred = blurLeft.sceneok <= 0;
      if (!blurred) blurLeft.sceneok--;
    }
    console.log(`  image kind=${kind} model=${body.model} safe_mode=${body.safe_mode} aspect=${body.aspect_ratio ?? `${body.width}x${body.height}`} resolution=${body.resolution ?? "-"} blurred=${blurred}`);
    res.writeHead(200, { "content-type": "application/json", "x-venice-is-blurred": String(blurred), "x-venice-is-content-violation": "false" });
    return res.end(JSON.stringify({ id: "img", images: Array.from({ length: body.variants ?? 1 }, () => WEBP) }));
  }
  if (path === "/image/edit" || path === "/image/multi-edit") {
    // Edição a partir de imagens base (Qwen Edit Uncensored). Campos como no swagger: /image/edit usa `model` e `image`;
    // /image/multi-edit usa `modelId` e `images`. Resposta BINÁRIA (a imagem) + x-venice-is-blurred; prompt até 1500
    // caracteres (promptCharacterLimit do qwen-edit-uncensored); safe_mode padrão true (sem false, vem borrada).
    const multi = path === "/image/multi-edit";
    const model = multi ? body.modelId : body.model;
    const images = multi ? body.images : [body.image];
    const bad = (message) => json(res, { error: message }, 400);
    if (!model) return bad("model is required");
    if (!Array.isArray(images) || !images.length || images.some((i) => typeof i !== "string" || !i)) return bad("image(s) must be base64 strings");
    if (/qwen-edit/.test(model) && String(body.prompt ?? "").length > 1500) return bad(`prompt exceeds ${1500} characters`);
    // Máximo de imagens base por modelo (constraints.maxInputImages da amostra real; ausente = 3, como a Venice).
    const spec = INPAINT_MODELS.data.find((m) => m.id === model)?.model_spec;
    const maxImages = spec?.constraints?.maxInputImages ?? (spec?.constraints?.combineImages === false ? 1 : 3);
    if (images.length > maxImages) return bad(`${model} accepts at most ${maxImages} images`);
    const forced = modelOutcome(model);
    if (forced === "error") return json(res, { error: "mock: erro interno" }, 500);
    if (forced === "refuse") return json(res, { error: "content policy", credits_refunded: true }, 422);
    if (forced) {
      console.log(`  image kind=edit model=${model} ${forced} (simulado) imagens=${images.length}`);
      res.writeHead(200, { "content-type": "image/png", "x-venice-is-blurred": String(forced === "blur"), "x-venice-is-content-violation": String(forced === "block") });
      return res.end(PNG);
    }
    if ((blurLeft.edit422 ?? 0) > 0) {
      blurLeft.edit422--;
      console.log(`  edit 422 (recusa simulada) imagens=${images.length}`);
      return json(res, { error: "content policy" }, 422);
    }
    // "Editar imagem" do admin (lib/ai/edit-image.ts): 1 imagem base; com safe_mode ligado (imagem comum) não vem
    // borrada, só a mesma simulação de borrão (MOCK_VENICE_BLUR=edit:N) vale com safe_mode desligado (íntima).
    const adminEdit = /^(Edit the input image|Create the scene)/.test(String(body.prompt ?? ""));
    const blurred = adminEdit && body.safe_mode !== false ? false : body.safe_mode !== false || (blurLeft.edit ?? 0) > 0;
    if (body.safe_mode === false && blurred) blurLeft.edit--;
    console.log(`  image kind=edit model=${model} imagens=${images.length} safe_mode=${body.safe_mode} aspect=${body.aspect_ratio} resolution=${body.resolution ?? "-"} prompt=${String(body.prompt).length} blurred=${blurred}`);
    res.writeHead(200, { "content-type": "image/png", "x-venice-is-blurred": String(blurred), "x-venice-is-content-violation": "false" });
    return res.end(PNG);
  }
  if (path === "/audio/speech") {
    // Mesmas regras da Venice: MiniMax e xAI só aceitam as vozes da própria lista; Kokoro usa `language`.
    if (/minimax/.test(body.model ?? "") && !MINIMAX_VOICES.includes(body.voice)) return json(res, { error: `invalid voice ${body.voice}` }, 400);
    if (/xai/.test(body.model ?? "") && !XAI_VOICES.includes(body.voice)) return json(res, { error: `invalid voice ${body.voice}` }, 400);
    // ElevenLabs e Gemini (conferido ao vivo, dez/2026): ids de voz exatos; ElevenLabs só aceita `language` curto ("pt", não "pt-BR");
    // os dois recusam texto sexual (ElevenLabs: HTTP 500; Gemini: HTTP 400 "content policy"); marcadores do xAI seriam LIDOS em voz alta.
    const refusing = /elevenlabs|gemini/.test(body.model ?? "");
    if (/elevenlabs/.test(body.model ?? "")) {
      if (!ELEVENLABS_VOICES.includes(body.voice)) return json(res, { error: "The requested voice is not available. Check the Voice ID and try again." }, 400);
      if (body.language && !/^[a-z]{2,3}$/.test(body.language)) return json(res, { error: "Invalid request parameters: language" }, 400);
    }
    if (/gemini/.test(body.model ?? "") && !GEMINI_VOICES.includes(body.voice)) return json(res, { error: `Voice "${body.voice}" is not supported by model "${body.model}".` }, 400);
    if (refusing && /\b(sexo|gozar|penetr\w*|calcinha|gemeu|gemido)\b/i.test(body.input ?? "")) {
      console.log(`  speech RECUSA (${body.model}): texto sexual «${String(body.input).slice(0, 50)}»`);
      return /gemini/.test(body.model) ? json(res, { error: "The request was rejected due to content policy violations." }, 400) : json(res, { error: "Internal server error" }, 500);
    }
    if (refusing && /\[(pause|long-pause|breath|inhale|exhale|sigh|moan|moan_loud|moan_whisper|playmusic|pausemusic)\]|<\/?(soft|whisper|loud|slow|fast)>|<#[\d.]+#>/.test(body.input ?? "")) {
      console.log(`  speech ATENÇÃO: marcador de outro modelo chegou ao ${body.model} (seria lido em voz alta) «${String(body.input).slice(0, 80)}»`);
    }
    const input = body.input ?? "";
    const pauses = (input.match(/<#[\d.]+#>/g) ?? []).length + (input.match(/\[(long-)?pause\]/g) ?? []).length;
    const rate = TTS_RPM > 0 ? ttsRateHeaders() : { allowed: true, headers: {} };
    if (!rate.allowed) {
      console.log(`  speech 429 (limite de ${TTS_RPM}/min)`);
      res.writeHead(429, { "content-type": "application/json", ...rate.headers });
      return res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    }
    const tags = input.match(/\[(breath|inhale|exhale|sigh|moan)\]/g) ?? [];
    // Embrulhos do xAI que chegaram (<soft>, <whisper>, <loud>...): o Prazer Guiado mapeia [moan_loud]/[moan_whisper] neles.
    const wraps = [...new Set([...input.matchAll(/<(soft|whisper|loud|slow|fast|emphasis)>/g)].map((m) => m[1]))];
    const soft = wraps.length ? ` <${wraps.join(",")}>` : "";
    // Marcas que NÃO podem chegar ao TTS (viram texto lido em voz alta): música e as de gemido do app.
    if (/\[(playmusic|pausemusic|moan_loud|moan_whisper)\]/.test(input)) console.log(`  speech ATENÇÃO: marca interna chegou ao TTS «${input.slice(0, 80)}»`);
    console.log(`  speech voice=${body.voice} speed=${body.speed ?? "-"} language=${body.language ?? "-"} format=${body.response_format} chars=${input.length} pausas=${pauses}${soft}${tags.length ? ` efeitos=${tags.join("")} «${input.slice(0, 60)}»` : ""}`);
    if (body.response_format === "wav") {
      res.writeHead(200, { "content-type": "audio/wav", ...rate.headers });
      return res.end(fakeSpeechWav(input));
    }
    res.writeHead(200, { "content-type": "audio/mpeg", ...rate.headers });
    return res.end(MP3);
  }
  if (path === "/audio/queue") {
    // Como a Venice: campos que o modelo não aceita são recusados (additionalProperties: false por modelo).
    const music = /music/.test(body.model ?? "");
    if (body.force_instrumental !== undefined && body.model !== "elevenlabs-music") return json(res, { error: "force_instrumental not supported" }, 400);
    if (body.loop !== undefined && body.model !== "elevenlabs-sound-effects-v2") return json(res, { error: "loop not supported" }, 400);
    console.log(`  queue model=${body.model} seconds=${body.duration_seconds}${music ? ` música «${String(body.prompt).slice(0, 70)}…»` : ""}`);
    const queueId = `q-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    audioCfg.seen += 1;
    if (audioCfg.failAt.includes(audioCfg.seen)) failedQueues.add(queueId);
    return json(res, { model: body.model, queue_id: queueId, status: "QUEUED" });
  }
  if (path === "/audio/retrieve") {
    const count = (polls.get(body.queue_id) ?? 0) + 1;
    polls.set(body.queue_id, count);
    if (count < 2) return json(res, { status: "PROCESSING" });
    // Pedido marcado em /__mock/audio: processa na 1ª consulta e falha na seguinte (as faixas irmãs ficam prontas na mesma).
    if (failedQueues.has(body.queue_id)) return json(res, { status: "FAILED", error: "falha simulada pelo mock" });
    // Sonilo devolve M4A (audio/mp4); os demais, MP3. Os bytes são de mentira (ninguém decodifica no servidor).
    res.writeHead(200, { "content-type": /sonilo/.test(body.model ?? "") ? "audio/mp4" : "audio/mpeg" });
    return res.end(MP3);
  }
  if (path === "/audio/complete") return json(res, { ok: true });
  json(res, { error: "not mocked" }, 404);
}).listen(PORT, "127.0.0.1", () => console.log(`mock Venice em http://127.0.0.1:${PORT}/api/v1`));
