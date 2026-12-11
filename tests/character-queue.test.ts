import { describe, expect, it } from "vitest";
import { characterIdsWithAnyStory } from "@/lib/character-stories";

// Fila de personagens (Descobrir e /buscar, excludeAnonymousOnly): o conjunto "desejado" são só as histórias lançadas
// com format = 'story'; conto anônimo não conta como vínculo.
const normal = new Set(["s1", "s2"]);
const byCharacter = new Map<string, Set<string>>([
  ["so-anonima", new Set(["a1", "a2"])],
  ["mista", new Set(["a1", "s1"])],
  ["normal", new Set(["s2"])],
  ["sem-historia", new Set()],
  ["individual-herda-casal", new Set(["s1"])],
]);

describe("fila de personagens sem contos anônimos", () => {
  it("só anônima fica fora; mista e normal ficam; sem história fica fora", () => {
    const keep = characterIdsWithAnyStory(byCharacter, normal);
    expect(keep.has("so-anonima")).toBe(false);
    expect(keep.has("mista")).toBe(true);
    expect(keep.has("normal")).toBe(true);
    expect(keep.has("sem-historia")).toBe(false);
    expect(keep.has("individual-herda-casal")).toBe(true);
  });
  it("sem nenhuma história normal, ninguém entra", () => {
    expect(characterIdsWithAnyStory(byCharacter, new Set()).size).toBe(0);
  });
});
