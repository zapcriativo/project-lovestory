import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guidedActImagePrompt } from "@/lib/guided/image";
import { GUIDED_CATEGORIES, GUIDED_PHASES, RESTRICTION_IDS } from "@/lib/guided/options";

// Atos finais da migration 20270101000000: rascunho, sem imagem/áudio, restrições conhecidas e prompt de imagem sem texto explícito.
const sql = readFileSync("supabase/migrations/20270101000000_guided_final_acts.sql", "utf8");
const rows = [...sql.matchAll(/\('(6d000000-[0-9a-f-]+)', '([a-z0-9-]+)', '([^']+)', 'final', 'final',\s*'((?:[^']|'')*)',\s*'\{([^}]*)\}', '\{([^}]*)\}', '\{([^}]*)\}', (\d+), (\d+),\s*'((?:[^']|'')*)',\s*(\d+)\)/g)].map((m) => ({
  id: m[1],
  slug: m[2],
  name: m[3],
  furniture: m[5],
  tags: m[6] ? m[6].split(",") : [],
  toys: m[7],
  min: Number(m[8]),
  max: Number(m[9]),
  imagePrompt: m[10],
}));

describe("migration dos atos finais", () => {
  it("semeia os 3 finais pedidos, em rascunho (sem coluna published nem image_path), sem sobrescrever dados", () => {
    expect(rows.map((r) => r.name)).toEqual(["Os dois gozam juntos", "Ele goza na boca dela", "Ele goza nos peitos dela"]);
    expect(sql).toMatch(/on conflict do nothing/);
    expect(sql).not.toMatch(/insert into public\.guided_acts \([^)]*\b(published|image_path)\b/);
    expect(sql).toMatch(/phase in \('aquecimento', 'ato', 'final'\)/);
    expect(sql).toMatch(/category in \('aquecimento', 'oral', 'posicao', 'anal', 'final'\)/);
    expect(GUIDED_PHASES).toContain("final");
    expect(GUIDED_CATEGORIES).toContain("final");
  });

  it("restrições conhecidas (o 'juntos' não tem), sem brinquedo exigido e tempos curtos", () => {
    const bySlug = Object.fromEntries(rows.map((r) => [r.slug, r]));
    expect(bySlug["gozam-juntos"].tags).toEqual([]);
    expect(bySlug["goza-na-boca"].tags).toEqual(["gozar_na_boca"]);
    expect(bySlug["goza-nos-peitos"].tags).toEqual(["gozar_nos_peitos"]);
    for (const r of rows) {
      for (const t of r.tags) expect(RESTRICTION_IDS).toContain(t);
      expect(r.min).toBeGreaterThanOrEqual(60);
      expect(r.max).toBeLessThanOrEqual(120);
      expect(r.min).toBeLessThanOrEqual(r.max);
    }
    expect(sql).not.toMatch(/required_toy/);
  });

  it("o prompt de imagem é só pose, em inglês, sem termo explícito, e passa pelo estilo de linha", () => {
    for (const r of rows) {
      expect(r.imagePrompt).toMatch(/woman/);
      expect(r.imagePrompt).not.toMatch(/\b(cum|semen|sperm|ejaculat|penis|genital|vagina|orgasm|climax|nude|naked|fluid|sex)\w*/i);
      const full = guidedActImagePrompt({ name: r.name, image_prompt: r.imagePrompt });
      expect(full.toLowerCase()).toContain("woman");
    }
  });
});
