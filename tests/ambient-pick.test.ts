import { describe, expect, it } from "vitest";
import { pickTrackByParagraph, pickTrackBySeconds } from "@/components/ambient-tracks";

const timed = [
  { startParagraph: 0, endParagraph: 3, startSeconds: 0, endSeconds: 60 },
  { startParagraph: 4, endParagraph: 9, startSeconds: 60, endSeconds: 150 },
  { startParagraph: 10, endParagraph: 14, startSeconds: 150, endSeconds: 200 },
];
const untimed = timed.map((t) => ({ ...t, startSeconds: null, endSeconds: null }));

describe("pickTrackBySeconds", () => {
  it("escolhe o trecho que contém o instante", () => {
    expect(pickTrackBySeconds(timed, 0)).toBe(0);
    expect(pickTrackBySeconds(timed, 59.9)).toBe(0);
    expect(pickTrackBySeconds(timed, 60)).toBe(1);
    expect(pickTrackBySeconds(timed, 149)).toBe(1);
    expect(pickTrackBySeconds(timed, 160)).toBe(2);
  });
  it("antes do primeiro vale o primeiro, depois do último vale o último", () => {
    expect(pickTrackBySeconds(timed, -5)).toBe(0);
    expect(pickTrackBySeconds(timed, 500)).toBe(2);
  });
  it("sem segundos devolve null (decide o parágrafo)", () => {
    expect(pickTrackBySeconds(untimed, 30)).toBeNull();
    expect(pickTrackBySeconds([], 30)).toBeNull();
  });
});

describe("pickTrackByParagraph", () => {
  it("escolhe o trecho que contém o parágrafo (limites inclusivos)", () => {
    expect(pickTrackByParagraph(untimed, 0)).toBe(0);
    expect(pickTrackByParagraph(untimed, 3)).toBe(0);
    expect(pickTrackByParagraph(untimed, 4)).toBe(1);
    expect(pickTrackByParagraph(untimed, 14)).toBe(2);
  });
  it("além do fim vale o último; um trecho só vale sempre 0", () => {
    expect(pickTrackByParagraph(untimed, 99)).toBe(2);
    expect(pickTrackByParagraph(untimed.slice(0, 1), 99)).toBe(0);
  });
});
