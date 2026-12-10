import { describe, expect, it } from "vitest";
import { insertTag } from "@/app/(app)/admin/prazer-guiado/insert-tag";

describe("insertTag (editor de falas do Prazer Guiado)", () => {
  it("insere no cursor, no meio do texto, com espaços dos dois lados", () => {
    const r = insertTag("Vem cá devagar", 7, 7, "[breath]");
    expect(r.value).toBe("Vem cá [breath] devagar");
    expect(r.value.slice(0, r.caret)).toBe("Vem cá [breath] ");
  });

  it("no começo e no fim", () => {
    expect(insertTag("oi", 0, 0, "[pause]").value).toBe("[pause] oi");
    const end = insertTag("oi", 2, 2, "[sigh]");
    expect(end.value).toBe("oi [sigh] ");
    expect(end.caret).toBe(end.value.length);
  });

  it("não duplica espaço que já existe", () => {
    const r = insertTag("oi  mundo", 3, 3, "[moan]");
    expect(r.value).toBe("oi [moan] mundo");
    expect(r.value.slice(r.caret)).toBe("mundo");
  });

  it("com texto selecionado, insere depois da seleção e não apaga nada", () => {
    const r = insertTag("Vem cá XXX devagar", 7, 10, "[pause]");
    expect(r.value).toBe("Vem cá XXX [pause] devagar");
    expect(r.value.slice(r.caret)).toBe("devagar");
    expect(insertTag("Oi", 0, 2, "[sigh]").value).toBe("Oi [sigh] ");
  });

  it("texto vazio e posições fora do limite", () => {
    expect(insertTag("", 0, 0, "[playmusic]").value).toBe("[playmusic] ");
    expect(insertTag("abc", 99, 120, "[sigh]").value).toBe("abc [sigh] ");
  });

  it("não passa do limite de caracteres", () => {
    const r = insertTag("a".repeat(10), 5, 5, "[breath]", 12);
    expect(r.value).toBe("a".repeat(10));
    expect(r.caret).toBe(5);
  });
});
