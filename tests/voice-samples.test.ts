import { describe, expect, it } from "vitest";
import { pickVoiceSamples, SAMPLE_MAX_CHARS } from "@/components/voice-samples";

const p1 = "A chuva batia na janela do apartamento em Lisboa, e Marina ainda segurava a xícara fria entre as mãos, sem saber se esperava por ele ou pelo fim da noite. O relógio da sala marcava onze e meia.";
const p2 = "— Você veio — ela disse, baixinho, sem se mexer. — Eu achei que não vinha mais. Ele tirou o casaco molhado e ficou parado na porta, olhando para ela como quem pede licença.";
const p3 = "O corredor estava vazio e a luz do hall piscava de leve, num ritmo que ninguém ali parecia notar. Havia cheiro de café requentado e de madeira velha por toda parte.";

describe("pickVoiceSamples", () => {
  it("devolve lista vazia sem texto", () => {
    expect(pickVoiceSamples("")).toEqual([]);
    expect(pickVoiceSamples("## Só um título\n\n---\n\n{{asset:123e4567-e89b-12d3-a456-426614174000}}")).toEqual([]);
  });

  it("tira a marcação e respeita o tamanho máximo", () => {
    const body = `## Capítulo\n\n${p1}\n\n---\n\n{{asset:123e4567-e89b-12d3-a456-426614174000}}\n\n*${p2}*\n\n${p3}`;
    const samples = pickVoiceSamples(body);
    expect(samples.length).toBeGreaterThan(0);
    for (const s of samples) {
      expect(s.length).toBeLessThanOrEqual(SAMPLE_MAX_CHARS);
      expect(s).not.toMatch(/##|---|\{\{|\*/);
    }
  });

  it("prefere trechos com diálogo", () => {
    const samples = pickVoiceSamples([p1, p2, p3].join("\n\n"));
    expect(samples.every((s) => /—/.test(s))).toBe(true);
  });

  it("corta em fim de frase e não repete trechos", () => {
    const long = Array.from({ length: 30 }, (_, i) => `${p1} (${i})`).join("\n\n");
    const samples = pickVoiceSamples(long, 5);
    expect(samples).toHaveLength(5);
    expect(new Set(samples).size).toBe(5);
    for (const s of samples) expect(s).toMatch(/[.!?…)]["”»]?$/);
  });

  it("frase única gigante é cortada em palavra inteira", () => {
    const [s] = pickVoiceSamples("palavra ".repeat(200));
    expect(s.length).toBeLessThanOrEqual(SAMPLE_MAX_CHARS);
    expect(s.endsWith("palavra")).toBe(true);
  });
});
