// Validação do formulário "Gerar com IA" (server action startGeneration). Módulo puro, testável.
import { z } from "zod";
import { MAX_CHOSEN_TAGS } from "@/lib/ai/tags";
import { MAX_MINUTES, MIN_MINUTES, maxMinutesFor } from "@/lib/ai/length";
import { isActId, MAX_ACTS } from "@/lib/ai/acts";
import { DEFAULT_ERA, ERAS } from "@/lib/eras";
import { COVER_STYLE_CHOICES } from "@/lib/ai/cover-style";
import { normalizeEthnicities } from "@/lib/ai/ethnicity";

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
  /** Idioma do texto original (código de `languages` ativo; padrão pt-BR). Existência e estado são checados na action. */
  language: z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/, "Idioma inválido.").max(35).optional().default("pt-BR"),
  /** Narra também as traduções: "on" | "off". Ausente = igual a `narration`. */
  translate_narration: z.enum(["on", "off"]).optional(),
  /** Idiomas extras (campo repetido `translate_to`): texto e metadados traduzidos no mesmo job. Existência checada na action. */
  translateTo: z.array(z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/, "Idioma inválido.")).max(12, "Escolha no máximo 12 idiomas extras.").default([]),
  /** Paleta / direção de arte das imagens (opcional, ex.: a da parte anterior de uma série). Vazia: a IA deriva do lugar e do clima. */
  art_direction: z.string().trim().max(600, "Paleta/direção de arte: no máximo 600 caracteres.").optional().default(""),
  /** Personagens já cadastradas que voltam nesta história (campo repetido `cast_ids` no formulário). */
  castIds: z.array(z.uuid()).max(4, "Escolha no máximo 4 personagens do elenco.").default([]),
  /** Tags de representação/estilo escolhidas pelo editor (campo repetido `tag_slugs`). Existência e tipo são checados na action. */
  tagSlugs: z.array(z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Tag inválida.")).max(MAX_CHOSEN_TAGS, `Escolha no máximo ${MAX_CHOSEN_TAGS} tags.`).default([]),
  /**
   * Etnia/fisionomia e cabelo das personagens NOVAS (campo repetido `ethnicities`; ids de ETHNICITY_GROUPS em lib/ai/ethnicity.ts).
   * Valor desconhecido é descartado em silêncio (não é erro); com elenco existente (`cast_ids`) a action ignora tudo.
   */
  ethnicities: z.array(z.string()).transform((ids) => normalizeEthnicities(ids)).default([]),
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
  /** Pessoa do texto: "third" (padrão) ou "first". O formato "anonymous" força "first". */
  point_of_view: z.enum(["third", "first"], { error: "Ponto de vista inválido." }).optional(),
  /** Quem narra em 1ª pessoa: id de uma personagem escolhida em `cast_ids`. Vazio/ausente = a IA escolhe na bíblia. */
  narrator_id: z.union([z.literal(""), z.uuid("Narradora inválida.")]).optional(),
  /** Época do cenário (lib/eras.ts; padrão "contemporary"; vazio = padrão). */
  era: z.union([z.literal(""), z.enum(ERAS, { error: "Época inválida." })]).optional(),
  /** Público-alvo da história: "30" | "40" | "50"; vazio/ausente = todos os adultos. */
  audience_min_age: z.union([z.literal(""), z.enum(["30", "40", "50"], { error: "Público-alvo inválido (30, 40 ou 50)." })]).optional(),
  /**
   * Estilo da capa: "auto" (padrão; o servidor decide por história, ~35% sensual em média/intensa, nunca em leve) | "sensual"
   * (capa sugestiva, nunca explícita; na leve, mais contida) | "romantic" (a capa de cena/conceito de sempre). Vazio = "auto".
   */
  cover_style: z.union([z.literal(""), z.enum(COVER_STYLE_CHOICES, { error: "Estilo de capa inválido." })]).optional(),
  /** "story" (padrão) ou "anonymous" (conto anônimo enviado: 1ª pessoa, com assinatura "Nome - Cidade"). */
  format: z.enum(["story", "anonymous"], { error: "Formato inválido." }).optional(),
}).transform((d) => {
  // Conto anônimo é sempre em 1ª pessoa (quem enviou é quem narra).
  const format = d.format ?? "story";
  const pointOfView = format === "anonymous" ? ("first" as const) : (d.point_of_view ?? "third");
  return {
    ...d,
    format,
    point_of_view: pointOfView,
    narrator_id: d.narrator_id || undefined,
    era: d.era || DEFAULT_ERA,
    cover_style: d.cover_style || ("auto" as const),
    audience_min_age: d.audience_min_age ? (Number(d.audience_min_age) as 30 | 40 | 50) : undefined,
  };
}).refine((d) => !d.narrator_id || d.point_of_view === "first", {
  path: ["narrator_id"],
  message: "Escolher quem narra só vale na primeira pessoa.",
}).refine((d) => !d.narrator_id || d.castIds.includes(d.narrator_id), {
  path: ["narrator_id"],
  message: "Quem narra precisa estar no elenco escolhido.",
}).refine((d) => !d.translateTo.some((l) => l.toLowerCase() === d.language.toLowerCase()), {
  path: ["translateTo"],
  message: "Não traduza para o idioma original.",
}).refine((d) => d.minutes <= maxMinutesFor(d.intensity), {
  // Só a intensa tem teto menor que o geral (abertura curta, cena longa, desfecho curto).
  path: ["minutes"],
  message: `Intensidade intensa: no máximo ${maxMinutesFor("intensa")} minutos.`,
});

