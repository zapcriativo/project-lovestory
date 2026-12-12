// speech() do app contra a Venice FALSA (scripts/mock-venice.mjs) com os modelos novos: ids de voz exatos, `language` do
// ElevenLabs só em código curto e a recusa de texto sexual (ElevenLabs HTTP 500, Gemini HTTP 400).
import { spawn, type ChildProcess } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const PORT = 4577;
let mock: ChildProcess;
let client: typeof import("@/lib/venice/client");
let tts: typeof import("@/lib/ai/tts-batch");

beforeAll(async () => {
  process.env.VENICE_API_KEY = "mock";
  process.env.VENICE_BASE_URL = `http://127.0.0.1:${PORT}/api/v1`;
  mock = spawn(process.execPath, ["scripts/mock-venice.mjs"], { env: { ...process.env, MOCK_VENICE_PORT: String(PORT) }, stdio: "ignore" });
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`http://127.0.0.1:${PORT}/api/v1/models`);
      break;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  client = await import("@/lib/venice/client");
  tts = await import("@/lib/ai/tts-batch");
});
afterAll(() => {
  mock?.kill();
});

describe("speech() contra o mock com ElevenLabs e Gemini", () => {
  it("ElevenLabs: voz exata e language pt-BR vira pt (senão o fornecedor dá 400)", async () => {
    const audio = await client.speech("Ela subiu a escada devagar.", { model: "tts-elevenlabs-turbo-v2-5", voice: "Alice", language: "pt-BR" });
    expect(audio.length).toBeGreaterThan(10);
    await expect(client.speech("Oi.", { model: "tts-elevenlabs-turbo-v2-5", voice: "alice" })).rejects.toMatchObject({ status: 400 });
  });

  it("Gemini: voz exata e language pt-BR aceito", async () => {
    expect((await client.speech("Ela subiu a escada devagar.", { model: "tts-gemini-3-1-flash", voice: "Kore", language: "pt-BR" })).length).toBeGreaterThan(10);
    await expect(client.speech("Oi.", { model: "tts-gemini-3-1-flash", voice: "Ara" })).rejects.toMatchObject({ status: 400 });
  });

  it("texto sexual: ElevenLabs HTTP 500 e Gemini HTTP 400, com a mensagem de recusa para o admin", async () => {
    const el = await client.speech("Eles fizeram sexo a noite inteira.", { model: "tts-elevenlabs-turbo-v2-5", voice: "Alice" }).catch((e) => e);
    expect(el).toMatchObject({ status: 500 });
    expect(tts.ttsRefusalMessage(el, "tts-elevenlabs-turbo-v2-5")).toMatch(/ElevenLabs recusou/);
    const ge = await client.speech("Eles fizeram sexo a noite inteira.", { model: "tts-gemini-3-1-flash", voice: "Kore" }).catch((e) => e);
    expect(ge).toMatchObject({ status: 400 });
    expect(ge.message).toMatch(/política de conteúdo/);
    expect(tts.ttsRefusalMessage(ge, "tts-gemini-3-1-flash")).toMatch(/Gemini recusou/);
  });

  it("o xAI continua narrando o mesmo texto", async () => {
    expect((await client.speech("Eles fizeram sexo a noite inteira.", { model: "tts-xai-v1", voice: "ara" })).length).toBeGreaterThan(10);
  });
});
