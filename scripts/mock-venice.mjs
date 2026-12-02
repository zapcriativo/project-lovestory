// Mock local da API da Venice para testar a geração sem gastar créditos.
// Uso: node scripts/mock-venice.mjs  (porta 4555)
// e no .env.local: VENICE_API_KEY=mock  VENICE_BASE_URL=http://127.0.0.1:4555/api/v1
import { createServer } from "node:http";

const PORT = Number(process.env.MOCK_VENICE_PORT || 4555);
// WEBP 1x1 válido.
const WEBP = "UklGRiQAAABXRUJQVlA4IBgAAAAwAQCdASoBAAEAAwA0JaQAA3AA/vuUAAA=";
const MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0, 0, 0, 0, 0, 0, 0xff, 0xfb, 0x90, 0x64, ...new Array(400).fill(0)]);
const polls = new Map();

const lorem = (n, seed) =>
  Array.from({ length: n }, (_, i) =>
    i % 5 === 4
      ? `— Você também sente isso? — perguntou, a voz baixa. ${seed}`
      : `A noite seguia lenta e cada gesto dizia mais do que as palavras. ${seed} Havia uma pergunta suspensa no ar, e ninguém tinha pressa de respondê-la.`,
  ).join("\n\n");

function bible(chapters) {
  return {
    title: "Maré de Paraty",
    subtitle: "Dez anos depois, um casamento em Paraty reacende o que ninguém esqueceu.",
    synopsis: "Clara e Luísa terminaram sem explicação. Agora, madrinhas do mesmo casamento, dividem uma pousada e um fim de semana inteiro.",
    tags: ["safico", "reencontro", "media"],
    setting: "Paraty, RJ, verão de 2026",
    tone: "Terceira pessoa, íntimo, sensorial",
    characters: [
      { name: "Clara", age: 32, description: "Arquiteta contida, ainda magoada.", visual: "woman, early 30s, dark wavy hair, olive skin, linen dress" },
      { name: "Luísa", age: 31, description: "Fotógrafa expansiva que foi embora sem avisar.", visual: "woman, early 30s, short copper hair, freckles, white shirt" },
    ],
    cover_brief: "Two adult women on a colonial cobblestone street in Paraty at dusk, foreheads almost touching, warm lanterns.",
    cover_alt: "Duas mulheres quase se tocando numa rua de pedras de Paraty ao entardecer.",
    chapters: Array.from({ length: chapters }, (_, i) => ({ number: i + 1, title: `Capítulo gerado ${i + 1}`, outline: "Algo acontece e termina num gancho." })),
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
    const chapters = Number(prompt.match(/Número de capítulos: (\d+)/)?.[1] ?? 6);
    const n = prompt.match(/Escreva o capítulo (\d+)/)?.[1] ?? "1";
    const content = isBible
      ? bible(chapters)
      : {
          body: lorem(18, `(capítulo ${n})`) + "\n\n---\n\n" + lorem(6, "Depois da troca de cena."),
          summary: `Resumo do capítulo ${n}.`,
          image_prompt: "Two adult women laughing at a seaside bar at night",
          ambient_prompt: "waves on a quiet beach at night, distant samba",
        };
    return json(res, { choices: [{ message: { content: "```json\n" + JSON.stringify(content) + "\n```" }, finish_reason: "stop" }], cost: { usd: 0.004 } });
  }
  if (path === "/image/generate") return json(res, { id: "img", images: Array.from({ length: body.variants ?? 1 }, () => WEBP) });
  if (path === "/audio/speech") {
    res.writeHead(200, { "content-type": "audio/mpeg" });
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
