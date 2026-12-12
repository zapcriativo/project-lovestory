import { describe, expect, it } from "vitest";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { ethnicitiesForJob, ethnicityBlock, ETHNICITY_GROUPS } from "@/lib/ai/ethnicity";

// Espelha a montagem do input em `startGeneration` (lib/actions/generation.ts): `Object.fromEntries(formData)` + listas repetidas.
// `ethnicities` NÃO é desduplicado na action (vai cru para o schema, que normaliza); os demais são.
const uniq = (fd: FormData, k: string) => [...new Set(fd.getAll(k).map(String).filter(Boolean))];
function parseLikeAction(fd: FormData) {
  return startGenerationSchema.safeParse({
    ...Object.fromEntries(fd),
    castIds: uniq(fd, "cast_ids"),
    tagSlugs: uniq(fd, "tag_slugs"),
    ethnicities: fd.getAll("ethnicities").map(String),
    categoryIds: uniq(fd, "category_ids"),
    acts: uniq(fd, "acts"),
    translateTo: uniq(fd, "translate_to"),
  });
}
const base = () => {
  const fd = new FormData();
  fd.set("theme", "Um reencontro em Paraty, dez anos depois.");
  fd.set("minutes", "10");
  fd.set("intensity", "media");
  return fd;
};
const CAST = "11111111-1111-4111-8111-111111111111";

describe("startGeneration: parse do campo repetido `ethnicities` (FormData forjado)", () => {
  it("sem o campo: lista vazia e nada gravado", () => {
    const r = parseLikeAction(base());
    expect(r.success).toBe(true);
    const d = r.success ? r.data : null;
    expect(d?.ethnicities).toEqual([]);
    expect(ethnicitiesForJob(d?.ethnicities, d?.castIds)).toEqual([]);
  });

  it("campo repetido: duplicados somem, desconhecidos caem sem erro, ordem do catálogo", () => {
    const fd = base();
    for (const v of ["loiro", "negra", "negra", "marciano", "", " asiatica ", "__proto__", "<script>"]) fd.append("ethnicities", v);
    const r = parseLikeAction(fd);
    expect(r.success).toBe(true);
    expect(r.success && r.data.ethnicities).toEqual(["negra", "asiatica", "loiro"]);
  });

  it("valor único como string (campo não repetido) também funciona", () => {
    const fd = base();
    fd.set("ethnicities", "grisalho");
    const r = parseLikeAction(fd);
    expect(r.success && r.data.ethnicities).toEqual(["grisalho"]);
  });

  it("só valores desconhecidos: sucesso e lista vazia (nada vai para settings)", () => {
    const fd = base();
    fd.append("ethnicities", "xyz");
    const r = parseLikeAction(fd);
    expect(r.success).toBe(true);
    expect(r.success && ethnicitiesForJob(r.data.ethnicities, r.data.castIds)).toEqual([]);
  });

  it("com cast_ids forjado: o schema aceita, mas o que a action grava é sempre []", () => {
    const fd = base();
    fd.append("cast_ids", CAST);
    fd.append("ethnicities", "negra");
    fd.append("ethnicities", "loiro");
    const r = parseLikeAction(fd);
    expect(r.success).toBe(true);
    if (!r.success) return;
    expect(r.data.ethnicities).toEqual(["negra", "loiro"]);
    expect(ethnicitiesForJob(r.data.ethnicities, r.data.castIds)).toEqual([]);
  });

  it("cast_ids vazio (campo presente, string vazia) conta como SEM elenco", () => {
    const fd = base();
    fd.append("cast_ids", "");
    fd.append("ethnicities", "negra");
    const r = parseLikeAction(fd);
    expect(r.success && ethnicitiesForJob(r.data.ethnicities, r.data.castIds)).toEqual(["negra"]);
  });

  it("o contexto do editor não é tocado pelo parse", () => {
    const fd = base();
    fd.set("context", "  Ela é médica em Lisboa.  ");
    fd.append("ethnicities", "negra");
    const r = parseLikeAction(fd);
    expect(r.success && r.data.context).toBe("Ela é médica em Lisboa.");
  });
});

describe("ethnicityBlock: conteúdo do bloco", () => {
  const allIds = ETHNICITY_GROUPS.flatMap((g) => g.options.map((o) => o.id));
  it("nenhum termo explícito nem estereótipo de comportamento/profissão/papel sexual nos textos do catálogo e do bloco", () => {
    const text = [
      ...ETHNICITY_GROUPS.flatMap((g) => [g.label, ...g.options.flatMap((o) => [o.label, o.prompt])]),
      ethnicityBlock(allIds),
    ].join("\n").toLowerCase();
    for (const w of ["pau", "rola", "pica", "foder", "buceta", "tesão", "gemid", "exótic", "quente", "submiss", "empregad", "faxineir", "prostitut", "perigos", "criminos"]) {
      expect(text, `termo "${w}"`).not.toContain(w);
    }
  });
});
