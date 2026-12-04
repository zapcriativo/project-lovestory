// Mock local da API da Venice para testar a geração sem gastar créditos.
// Uso: node scripts/mock-venice.mjs  (porta 4555)
// e no .env.local: VENICE_API_KEY=mock  VENICE_BASE_URL=http://127.0.0.1:4555/api/v1
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_VENICE_PORT || 4555);
// WEBP 1x1 válido.
const WEBP = "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=";
const MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, ...new Array(400).fill(0)]);
const polls = new Map();
// Imagem borrada (como a Venice com Safe Venice): cabeçalho x-venice-is-blurred: true.
// MOCK_VENICE_BLUR="intimate:1,avatar:1" → a 1ª imagem íntima (safe_mode false) e o 1º avatar vêm borrados.
// Use 99 para "sempre". Vazio = nunca.
const blurLeft = Object.fromEntries(
  (process.env.MOCK_VENICE_BLUR || "")
    .split(",")
    .map((p) => p.trim().split(":"))
    .filter(([k]) => k)
    .map(([k, n]) => [k, Number(n || 1)]),
);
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
  return {
    title: "Maré de Paraty",
    subtitle: "Dez anos depois, um casamento em Paraty reacende o que ninguém esqueceu.",
    synopsis: "Clara e Luísa terminaram sem explicação. Agora, madrinhas do mesmo casamento, dividem uma pousada e um fim de semana inteiro.",
    tags: ["safico", "reencontro", "media"],
    setting: "Paraty, RJ, verão de 2026",
    tone: "Terceira pessoa, íntimo, sensorial",
    characters: [
      ...cast,
      ...(cast.length >= 2
        ? [{ name: "Paula", age: 30, description: "Dona da pousada, curiosa e discreta.", visual: "woman, 30, brown bob haircut, apron, warm smile", existing_slug: null }]
        : [
            { name: "Clara", age: 32, description: "Arquiteta contida, ainda magoada.", visual: "woman, early 30s, dark wavy hair, olive skin, linen dress", existing_slug: null },
            { name: "Luísa", age: 31, description: "Fotógrafa expansiva que foi embora sem avisar.", visual: "woman, early 30s, short copper hair, freckles, white shirt", existing_slug: null },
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
  console.log(req.method, path, body.model ?? "");

  if (path === "/chat/completions") {
    const prompt = body.messages.map((m) => m.content).join("\n");
    const isBible = prompt.includes("Crie a bíblia");
    if (prompt.includes("Ache a PRINCIPAL cena de sexo")) {
      // Análise da cena íntima: cena começando em ~55% do texto (até 8 parágrafos depois), com efeitos das
      // duas primeiras personagens e os momentos que viram imagem (1 ou 2).
      const total = [...prompt.matchAll(/^\[(\d+)\] /gm)].length;
      const names = [...(prompt.match(/^Personagens: (.+)\.$/m)?.[1] ?? "").matchAll(/([^,(]+) \(\d+ anos\)/g)].map((m) => m[1].trim());
      const start = Math.floor(total * 0.55);
      const end = Math.min(total - 1, start + 8);
      const moan = prompt.includes('"moan" (gemido)');
      // Sempre devolve gemido entre os sons (mesmo na leve/média) para provar que o servidor troca por suspiro.
      const sounds = moan ? ["breath", "sigh", "moan", "moan", "exhale"] : ["breath", "sigh", "moan", "inhale", "exhale"];
      const effects = Array.from({ length: 6 }, (_, i) => ({ paragraph: start + i, character: names[i % 2] ?? "narrador", sound: sounds[i % sounds.length] }));
      // Formato atual: "moments" (1 na leve/média; 2 na intensa, pedido com "EXATAMENTE 2 momentos").
      const two = prompt.includes("EXATAMENTE 2 momentos");
      const third = Math.max(1, Math.floor((end - start) / 3));
      const moments = two
        ? [
            { paragraph: start + third, image_prompt: "Two adult women kissing slowly on a bed, bare shoulders, hands in each other's hair, candlelight" },
            { paragraph: start + 2 * third, image_prompt: "Two nude adult women entwined on white sheets, one lying over the other, foreheads touching, candlelight" },
          ]
        : [{ paragraph: start, image_prompt: "Two adult women embracing in bed under a window, bare shoulders, white sheets, candlelight" }];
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
          ambient_prompt: "waves on a quiet beach at night, distant samba",
        };
    return json(res, { choices: [{ message: { content: "```json\n" + JSON.stringify(content) + "\n```" }, finish_reason: "stop" }], cost: { usd: 0.004 } });
  }
  if (path === "/image/generate") {
    const kind = body.safe_mode === false ? "intimate" : /profile portrait/i.test(body.prompt ?? "") ? "avatar" : "other";
    const blurred = (blurLeft[kind] ?? 0) > 0;
    if (blurred) blurLeft[kind]--;
    console.log(`  image kind=${kind} model=${body.model} safe_mode=${body.safe_mode} blurred=${blurred}`);
    res.writeHead(200, { "content-type": "application/json", "x-venice-is-blurred": String(blurred), "x-venice-is-content-violation": "false" });
    return res.end(JSON.stringify({ id: "img", images: Array.from({ length: body.variants ?? 1 }, () => WEBP) }));
  }
  if (path === "/audio/speech") {
    // Mesmas regras da Venice: MiniMax e xAI só aceitam as vozes da própria lista; Kokoro usa `language`.
    if (/minimax/.test(body.model ?? "") && !MINIMAX_VOICES.includes(body.voice)) return json(res, { error: `invalid voice ${body.voice}` }, 400);
    if (/xai/.test(body.model ?? "") && !XAI_VOICES.includes(body.voice)) return json(res, { error: `invalid voice ${body.voice}` }, 400);
    const input = body.input ?? "";
    const pauses = (input.match(/<#[\d.]+#>/g) ?? []).length + (input.match(/\[(long-)?pause\]/g) ?? []).length;
    const rate = TTS_RPM > 0 ? ttsRateHeaders() : { allowed: true, headers: {} };
    if (!rate.allowed) {
      console.log(`  speech 429 (limite de ${TTS_RPM}/min)`);
      res.writeHead(429, { "content-type": "application/json", ...rate.headers });
      return res.end(JSON.stringify({ error: "Rate limit exceeded" }));
    }
    const tags = input.match(/\[(breath|inhale|exhale|sigh|moan)\]/g) ?? [];
    console.log(`  speech voice=${body.voice} chars=${input.length} pausas=${pauses}${tags.length ? ` efeitos=${tags.join("")}` : ""}`);
    res.writeHead(200, { "content-type": "audio/mpeg", ...rate.headers });
    return res.end(MP3);
  }
  if (path === "/audio/queue") return json(res, { model: body.model, queue_id: `q-${Date.now()}`, status: "QUEUED" });
  if (path === "/audio/retrieve") {
    const count = (polls.get(body.queue_id) ?? 0) + 1;
    polls.set(body.queue_id, count);
    if (count < 2) return json(res, { status: "PROCESSING" });
    res.writeHead(200, { "content-type": "audio/mpeg" });
    return res.end(MP3);
  }
  if (path === "/audio/complete") return json(res, { ok: true });
  json(res, { error: "not mocked" }, 404);
}).listen(PORT, "127.0.0.1", () => console.log(`mock Venice em http://127.0.0.1:${PORT}/api/v1`));
