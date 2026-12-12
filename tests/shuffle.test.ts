import { describe, expect, it } from "vitest";
import { breakRuns, sampleRecent, shuffle, shuffleRecent } from "@/lib/shuffle";

const seq = (values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length];
};

describe("shuffle", () => {
  it("mantém os mesmos elementos e o tamanho, sem mutar a entrada", () => {
    const input = [1, 2, 3, 4, 5, 6];
    const copy = [...input];
    const out = shuffle(input, seq([0.1, 0.9, 0.5, 0.3, 0.7]));
    expect(input).toEqual(copy);
    expect([...out].sort()).toEqual(copy);
    expect(out).toHaveLength(6);
  });
  it("é determinístico com o mesmo rand", () => {
    const a = shuffle([1, 2, 3, 4, 5], seq([0.2, 0.8, 0.4, 0.6]));
    const b = shuffle([1, 2, 3, 4, 5], seq([0.2, 0.8, 0.4, 0.6]));
    expect(a).toEqual(b);
  });
  it("aguenta vazio, um item e rand = 1", () => {
    expect(shuffle([], () => 0.5)).toEqual([]);
    expect(shuffle([7], () => 0.5)).toEqual([7]);
    expect(shuffle([1, 2, 3], () => 1)).toHaveLength(3);
  });
});

describe("breakRuns", () => {
  it("quebra sequências com mais de 3 da mesma chave", () => {
    const items = ["a", "a", "a", "a", "a", "b", "c"];
    const out = breakRuns(items, (x) => x, 3);
    expect([...out].sort()).toEqual([...items].sort());
    let run = 1;
    for (let i = 1; i < out.length; i++) {
      run = out[i] === out[i - 1] ? run + 1 : 1;
      expect(run).toBeLessThanOrEqual(3);
    }
  });
  it("sem alternativa deixa como está", () => {
    expect(breakRuns(["a", "a", "a", "a", "a"], (x) => x, 3)).toEqual(["a", "a", "a", "a", "a"]);
  });
});

describe("shuffleRecent / sampleRecent", () => {
  it("só mexe na janela e mantém o resto na ordem", () => {
    const input = [1, 2, 3, 4, 5, 6, 7, 8];
    const out = shuffleRecent(input, 4, seq([0, 0, 0]));
    expect(out.slice(4)).toEqual([5, 6, 7, 8]);
    expect(out.slice(0, 4).sort()).toEqual([1, 2, 3, 4]);
    expect(input).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });
  it("amostra com o tamanho pedido, só da janela", () => {
    const out = sampleRecent([1, 2, 3, 4, 5, 6, 7, 8], 5, 3, seq([0.3, 0.6, 0.1]));
    expect(out).toHaveLength(3);
    out.forEach((n) => expect(n).toBeLessThanOrEqual(5));
  });
  it("janela maior que a lista não quebra", () => {
    expect(sampleRecent([1, 2], 30, 3, () => 0.5)).toHaveLength(2);
  });
});
