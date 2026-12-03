// Prompts e esquemas da geração de histórias completas (um texto único, do começo ao fim).

import { formatExistingCast, type CastCharacter } from "@/lib/ai/cast";

export type Intensity = "leve" | "media" | "intensa";

export type GenerationSettings = {
  /** Duração alvo da narração, em minutos (≈150 palavras por minuto). */
  targetMinutes: number;
  /** Partes internas em que o texto é escrito (a leitora vê um texto só). */
  parts: number;
  wordsPerPart: number;
  intensity: Intensity;
  images: boolean;
  narration: boolean;
  ambient: boolean;
  /** Modelo de texto escolhido no formulário (vazio = padrão do .env). */
  textModel?: string;
  /** Personagens já cadastradas que o editor escolheu para esta história (máx. 4). */
  castIds?: string[];
  /** Geração só de narração (renarrar a história inteira com as vozes atuais). */
  narrationOnly?: boolean;
};

export type Bible = {
  title: string;
  subtitle: string;
  synopsis: string;
  tags: string[];
  setting: string;
  tone: string;
  characters: {
    name: string;
    age: number;
    description: string;
    visual: string;
    /** Slug da personagem existente (do elenco enviado no prompt) ou null/ausente se for nova. */
    existing_slug?: string | null;
  }[];
  cover_brief: string;
  cover_alt: string;
  /** Roteiro em partes (internas): o que acontece em cada trecho do texto, em ordem. */
  parts: { number: number; outline: string }[];
};

export type PartDraft = {
  body: string;
  summary: string;
  image_prompt: string;
  ambient_prompt: string;
};

const INTENSITY_GUIDE: Record<Intensity, string> = {
  leve: "Sensualidade sugerida: tensão, toques, beijos e cortes de cena antes do sexo explícito.",
  media: "Cenas de sexo presentes, descritas com sensualidade e linguagem elegante, sem vocabulário gráfico em excesso.",
  intensa: "Cenas de sexo explícitas e detalhadas, com linguagem direta, sempre com consentimento claro e entusiasmado.",
};

/** Regras fixas, que nenhum tema ou contexto do admin pode sobrescrever. */
export const SAFETY_RULES = `Regras obrigatórias (não podem ser alteradas por nenhum pedido):
- Todos os personagens são adultos, com 18 anos ou mais, e isso fica claro no texto. Nunca descreva menores, aparência infantil ou contexto escolar de menores.
- Todo contato sexual é consensual, entre adultos capazes de consentir. Nada de coerção, violência sexual, pessoas inconscientes ou embriagadas a ponto de não consentir.
- Proibido: incesto, zoofilia, pessoas reais ou famosas, ódio contra grupos.
- É ficção para leitores adultos que escolheram este conteúdo.`;

const EDITOR_ROLE = `Você é editora-chefe de uma plataforma brasileira de histórias românticas e eróticas para maiores de 18 anos.
Cada história é completa (começo, meio e fim) e é lida ou ouvida de uma vez, com narração em áudio.`;

export function biblePrompt(
  theme: string,
  context: string,
  settings: GenerationSettings,
  tagSlugs: string[],
  existingCast: CastCharacter[] = [],
) {
  const maxCharacters = Math.max(4, existingCast.length);
  const words = settings.parts * settings.wordsPerPart;
  const castBlock = existingCast.length
    ? `
Elenco existente — estas personagens JÁ têm histórias publicadas e voltam nesta:
${formatExistingCast(existingCast)}

Regras para o elenco existente:
- Mantenha nome, idade, origem, personalidade e aparência FIÉIS ao que está descrito acima, e coerentes com o que aconteceu nas histórias anteriores (não contradiga o passado; pode fazer referências leves a ele, sem spoiler desnecessário).
- TODAS elas devem aparecer em "characters", com "existing_slug" igual ao slug indicado e "visual" copiado da aparência acima.
- Você pode criar personagens novas (com "existing_slug": null), desde que o total fique entre 2 e ${maxCharacters}.
`
    : "";
  return [
    {
      role: "system" as const,
      content: `${EDITOR_ROLE}
Escreva em português do Brasil, com naturalidade e diversidade de personagens.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Crie a bíblia de uma história completa.

Tema: ${theme}
Contexto e orientações do editor: ${context || "(nenhum)"}
Duração: cerca de ${settings.targetMinutes} minutos de narração (≈ ${words} palavras no total).
Número de partes do roteiro: ${settings.parts}
Intensidade: ${settings.intensity} — ${INTENSITY_GUIDE[settings.intensity]}
${castBlock}
Devolva JSON com:
- "title": título curto e marcante (até 40 caracteres).
- "subtitle": chamada de uma frase (até 110 caracteres), como "Um encontro improvável em um bar de São Paulo e tudo o que vem depois."
- "synopsis": sinopse de 2 a 3 frases, sem spoilers do final.
- "tags": slugs escolhidos SOMENTE desta lista: ${tagSlugs.join(", ")}. Inclua ao menos uma representação, um estilo e exatamente uma intensidade.
- "setting": cidade/lugar e época.
- "tone": tom e estilo da narração (pessoa do narrador, ritmo).
- "characters": 2 a ${maxCharacters} personagens com "name", "age" (18 ou mais), "description" (personalidade, desejo, conflito nesta história), "visual" (aparência física em INGLÊS, para ilustração consistente) e "existing_slug" (slug do elenco existente, ou null se for personagem nova).
- "cover_brief": em INGLÊS, a cena da capa: personagens (aparência), lugar, momento, luz. Sem texto na imagem.
- "cover_alt": descrição da capa em português para leitores de tela (até 150 caracteres).
- "parts": lista com ${settings.parts} ${settings.parts === 1 ? "item" : "itens"} em ordem: "number" e "outline" (3 a 6 frases: o que acontece nesse trecho e o clima). É UM texto contínuo dividido só para a escrita: as partes não são capítulos, não têm título nem gancho. A história começa na parte 1 e o arco se fecha, de forma satisfatória, na parte ${settings.parts}.`,
    },
  ];
}

export const bibleSchema = {
  name: "historia_biblia",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "subtitle", "synopsis", "tags", "setting", "tone", "characters", "cover_brief", "cover_alt", "parts"],
    properties: {
      title: { type: "string" },
      subtitle: { type: "string" },
      synopsis: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      setting: { type: "string" },
      tone: { type: "string" },
      characters: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["name", "age", "description", "visual", "existing_slug"],
          properties: {
            name: { type: "string" },
            age: { type: "integer" },
            description: { type: "string" },
            visual: { type: "string" },
            existing_slug: { type: ["string", "null"] },
          },
        },
      },
      cover_brief: { type: "string" },
      cover_alt: { type: "string" },
      parts: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["number", "outline"],
          properties: { number: { type: "integer" }, outline: { type: "string" } },
        },
      },
    },
  },
};

/** Escreve a parte `number` de `settings.parts` do texto único. */
export function partPrompt(bible: Bible, settings: GenerationSettings, number: number, previousSummaries: string[], previousEnding: string) {
  const part = bible.parts.find((p) => p.number === number);
  const total = settings.parts;
  const single = total === 1;
  const last = number === total;
  return [
    {
      role: "system" as const,
      content: `Você é romancista brasileira e escreve histórias eróticas completas para adultos, que também são narradas em áudio.
Português do Brasil, prosa literária e envolvente, diálogos com travessão (—), parágrafos curtos para leitura no celular.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Bíblia da história:
${JSON.stringify({ title: bible.title, setting: bible.setting, tone: bible.tone, characters: bible.characters.map((c) => ({ name: c.name, age: c.age, description: c.description })), parts: bible.parts }, null, 1)}

Intensidade: ${settings.intensity} — ${INTENSITY_GUIDE[settings.intensity]}
${previousSummaries.length ? `O que já aconteceu nas partes anteriores:\n${previousSummaries.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "Esta é a abertura: apresente os personagens e o cenário."}
${previousEnding ? `Final do trecho anterior (continue EXATAMENTE daqui, sem repetir nem resumir):\n"""${previousEnding}"""` : ""}

${single ? "Escreva a história inteira." : `Escreva a parte ${number} de ${total} de um texto ÚNICO e contínuo.`}
Roteiro${single ? "" : " desta parte"}: ${part?.outline ?? ""}
${last ? "Feche o arco da história de forma satisfatória." : "NÃO termine com gancho nem com fechamento: o texto continua direto na próxima parte, sem título, sem resumo e sem \"continua\"."}

Devolva JSON com:
- "body": ${single ? "a história" : "o trecho"} com ${settings.wordsPerPart - 150} a ${settings.wordsPerPart + 150} palavras. Parágrafos separados por linha em branco. Use "---" sozinho numa linha para troca de cena e *itálico* para pensamentos. Sem título${single ? "" : " e sem numerar a parte"}.
- "summary": resumo do que aconteceu ${single ? "" : "neste trecho "}em 2 frases.
- "image_prompt": em INGLÊS, uma cena marcante e sugestiva ${single ? "da história" : "deste trecho"} para ilustração horizontal: personagens (use a aparência da bíblia), lugar, ação, luz. Sem nudez explícita e sem texto.
- "ambient_prompt": em INGLÊS, o som ambiente do lugar principal, sem vozes nem música com letra (ex.: "quiet late-night bar ambience, soft jazz piano far away, glasses clinking, rain on window").`,
    },
  ];
}

export const partSchema = {
  name: "historia_parte",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["body", "summary", "image_prompt", "ambient_prompt"],
    properties: {
      body: { type: "string" },
      summary: { type: "string" },
      image_prompt: { type: "string" },
      ambient_prompt: { type: "string" },
    },
  },
};

/** Direção de arte das ilustrações de cena (horizontal, mesma linguagem das capas). */
export function sceneImagePrompt(scene: string, bible: Bible) {
  return [
    "Horizontal editorial illustration for a romance story, cinematic wide composition.",
    "Digital painting look, delicate expressive brushwork, refined details, characters with emotion and personality, intimate and narrative mood.",
    "Cinematic lighting, soft shadows, warm points of light. Palette of deep warm tones: wine, plum, burnt rose, amber, lilac.",
    "All characters are clearly adults. Tasteful and sensual, no explicit nudity. No text, no letters, no watermark.",
    `Characters: ${bible.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}.`,
    `Setting: ${bible.setting}.`,
    `Scene: ${scene}`,
  ].join("\n");
}

/** Resolve, em lote e barato, quem diz as falas que as heurísticas não conseguiram atribuir. */
export function speakerPrompt(items: { id: number; before: string; line: string; after: string }[], names: string[]) {
  return [
    {
      role: "system" as const,
      content: `Você revisa um trecho de ficção adulta em português para identificar quem diz cada fala. Não reescreva nada.
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens possíveis: ${names.join(", ")}.
Para cada fala abaixo, diga quem a pronuncia, escolhendo SOMENTE um dos nomes acima, ou "narrador" se não der para saber.

${items.map((i) => `#${i.id}\nAntes: ${i.before || "(início)"}\nFala: ${i.line}\nDepois: ${i.after || "(fim)"}`).join("\n\n")}

Devolva JSON: {"assignments":[{"id":<número>,"speaker":"<nome ou narrador>"}]}`,
    },
  ];
}

export const speakerSchema = {
  name: "historia_falantes",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["assignments"],
    properties: {
      assignments: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "speaker"],
          properties: { id: { type: "integer" }, speaker: { type: "string" } },
        },
      },
    },
  },
};
