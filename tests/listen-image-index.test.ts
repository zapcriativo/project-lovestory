import { describe, expect, it } from "vitest";
import { listenImageIndex } from "@/components/listen-mode";

const nulls = (n: number) => Array.from({ length: n }, () => ({ atSeconds: null }));

describe("listenImageIndex", () => {
  it("duração 0 (áudio carregando) mostra a primeira", () => {
    expect(listenImageIndex(nulls(4), 0, 0)).toBe(0);
    expect(listenImageIndex(nulls(4), 50, 0)).toBe(0);
  });
  it("sem atSeconds distribui uniformemente", () => {
    const imgs = nulls(4);
    expect(listenImageIndex(imgs, 0, 100)).toBe(0);
    expect(listenImageIndex(imgs, 24, 100)).toBe(0);
    expect(listenImageIndex(imgs, 25, 100)).toBe(1);
    expect(listenImageIndex(imgs, 99, 100)).toBe(3);
  });
  it("usa atSeconds quando presentes", () => {
    const imgs = [{ atSeconds: 0 }, { atSeconds: 30 }, { atSeconds: 90 }];
    expect(listenImageIndex(imgs, 29, 120)).toBe(0);
    expect(listenImageIndex(imgs, 30, 120)).toBe(1);
    expect(listenImageIndex(imgs, 89, 120)).toBe(1);
  });
  it("tempo antes da primeira imagem mostra a primeira", () => {
    expect(listenImageIndex([{ atSeconds: 10 }, { atSeconds: 40 }], 2, 60)).toBe(0);
  });
  it("tempo depois da última mostra a última", () => {
    expect(listenImageIndex([{ atSeconds: 0 }, { atSeconds: 40 }], 500, 60)).toBe(1);
  });
});
