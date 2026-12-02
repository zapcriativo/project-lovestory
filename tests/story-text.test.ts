import { describe, expect, it } from "vitest";
import { assetIds, countWords, parseStoryText } from "@/lib/story-text";

describe("parseStoryText", () => {
  it("separa parágrafos, títulos, cenas e assets", () => {
    const id = "0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11";
    const blocks = parseStoryText(`## Abertura\n\nEla *riu* e disse **agora**.\n\n---\n\n{{asset:${id}}}`);
    expect(blocks).toEqual([
      { type: "h2", text: "Abertura" },
      { type: "p", parts: [{ text: "Ela " }, { text: "riu", em: true }, { text: " e disse " }, { text: "agora", strong: true }, { text: "." }] },
      { type: "hr" },
      { type: "asset", id },
    ]);
    expect(assetIds(`x\n\n{{asset:${id}}}`)).toEqual([id]);
  });

  it("não interpreta HTML", () => {
    const [block] = parseStoryText("<script>alert(1)</script>");
    expect(block).toEqual({ type: "p", parts: [{ text: "<script>alert(1)</script>" }] });
  });

  it("conta palavras ignorando marcações", () => {
    expect(countWords("Uma *noite* longa.\n\n---\n\n{{asset:0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11}}")).toBe(3);
  });
});
