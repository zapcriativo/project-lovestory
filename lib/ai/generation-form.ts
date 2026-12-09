// Validação do formulário "Gerar com IA" (server action startGeneration). Módulo puro, testável.
import { z } from "zod";
import { MAX_CHOSEN_TAGS } from "@/lib/ai/tags";
import { MAX_MINUTES, MIN_MINUTES, maxMinutesFor } from "@/lib/ai/length";
import { isActId, MAX_ACTS } from "@/lib/ai/acts";

export const startGenerationSchema = z.object({
  theme: z.string().trim().min(10, "Descreva o tema com pelo menos 10 caracteres.").max(500),
  context: z.string().trim().max(4000).optional().default(""),
  /** Duração alvo da narração em minutos (o texto sai com ~150 palavras por minuto). */
  minutes: z.coerce
    .number()
    .int("Duração em minutos inteiros.")
    .min(MIN_MINUTES, `Duração mínima: ${MIN_MINUTES} minutos.`)
    .max(MAX_MINUTES, `Duração máxima: ${MAX_MINUTES} minutos.`),
  intensity: z.enum(["leve", "media", "intensa"]),
  images: z.literal("on").optional(),
  narration: z.literal("on").optional(),
  ambient: z.literal("on").optional(),
  text_model: z.string().trim().optional(),
  /** Paleta / direção de arte das imagens (opcional, ex.: a da parte anterior de uma série). Vazia: a IA deriva do lugar e do clima. */
  art_direction: z.string().trim().max(600, "Paleta/direção de arte: no máximo 600 caracteres.").optional().default(""),
  /** Personagens já cadastradas que voltam nesta história (campo repetido `cast_ids` no formulário). */
  castIds: z.array(z.uuid()).max(4, "Escolha no máximo 4 personagens do elenco.").default([]),
  /** Tags de representação/estilo escolhidas pelo editor (campo repetido `tag_slugs`). Existência e tipo são checados na action. */
  tagSlugs: z.array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Tag inválida.")).max(MAX_CHOSEN_TAGS, `Escolha no máximo ${MAX_CHOSEN_TAGS} tags.`).default([]),
  /** Categorias (temas) da história (campo repetido `category_ids`): a história rascunho nasce já ligada a elas. Existência checada na action. */
  categoryIds: z.array(z.uuid("Categoria inválida.")).max(10, "Escolha no máximo 10 categorias.").default([]),
  /**
   * Atos e posições da cena íntima, NA ORDEM em que a história deve percorrê-los (campo repetido `acts`; ids de
   * ACT_OPTIONS em lib/ai/acts.ts). Vazio = a action sorteia o padrão (4 atos, o 1º sempre sexo oral).
   */
  acts: z
    .array(z.string().trim())
    .max(MAX_ACTS, `Escolha no máximo ${MAX_ACTS} atos e posições.`)
    .refine((list) => list.every(isActId), "Ato ou posição inválido.")
    .default([]),
}).refine((d) => d.minutes <= maxMinutesFor(d.intensity), {
  // Só a intensa tem teto menor que o geral (abertura curta, cena longa, desfecho curto).
  path: ["minutes"],
  message: `Intensidade intensa: no máximo ${maxMinutesFor("intensa")} minutos.`,
});

