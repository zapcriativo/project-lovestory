// Prompts e esquemas da geração de novelinhas.

export type Intensity = "leve" | "media" | "intensa";

export type GenerationSettings = {
  chapters: number;
  tier: "free" | "premium";
  intensity: Intensity;
  wordsPerChapter: number;
  images: boolean;
  narration: boolean;
  ambient: boolean;
  /** Modelo de texto escolhido no formulário (vazio = padrão do .env). */
  textModel?: string;
};

export type Bible = {
  title: string;
  subtitle: string;
  synopsis: string;
  tags: string[];
  setting: string;
  tone: string;
  characters: { name: string; age: number; description: string; visual: string }[];
  cover_brief: string;
  cover_alt: string;
  chapters: { number: number; title: string; outline: string }[];
};

export type ChapterDraft = {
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

export function biblePrompt(theme: string, context: string, settings: GenerationSettings, tagSlugs: string[]) {
  return [
    {
      role: "system" as const,
      content: `Você é editora-chefe de uma plataforma brasileira de novelinhas românticas e eróticas para maiores de 18 anos, publicadas em capítulos semanais.
Escreva em português do Brasil, com naturalidade, diversidade de personagens e um gancho no fim de cada capítulo.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Crie a bíblia de uma novelinha.

Tema: ${theme}
Contexto e orientações do editor: ${context || "(nenhum)"}
Número de capítulos: ${settings.chapters}
Intensidade: ${settings.intensity} — ${INTENSITY_GUIDE[settings.intensity]}

Devolva JSON com:
- "title": título curto e marcante (até 40 caracteres).
- "subtitle": chamada de uma frase (até 110 caracteres), como "Um encontro improvável em um bar de São Paulo e tudo o que vem depois."
- "synopsis": sinopse de 2 a 3 frases, sem spoilers do final.
- "tags": slugs escolhidos SOMENTE desta lista: ${tagSlugs.join(", ")}. Inclua ao menos uma representação, um estilo e exatamente uma intensidade.
- "setting": cidade/lugar e época.
- "tone": tom e estilo da narração (pessoa do narrador, ritmo).
- "characters": 2 a 4 personagens com "name", "age" (18 ou mais), "description" (personalidade, desejo, conflito) e "visual" (aparência física em INGLÊS, para ilustração consistente).
- "cover_brief": em INGLÊS, a cena da capa: personagens (aparência), lugar, momento, luz. Sem texto na imagem.
- "cover_alt": descrição da capa em português para leitores de tela (até 150 caracteres).
- "chapters": lista com ${settings.chapters} itens: "number", "title" (curto) e "outline" (3 a 5 frases: o que acontece, o clima e o gancho final). O arco termina no último capítulo.`,
    },
  ];
}

export const bibleSchema = {
  name: "novelinha_biblia",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "subtitle", "synopsis", "tags", "setting", "tone", "characters", "cover_brief", "cover_alt", "chapters"],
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
          required: ["name", "age", "description", "visual"],
          properties: { name: { type: "string" }, age: { type: "integer" }, description: { type: "string" }, visual: { type: "string" } },
        },
      },
      cover_brief: { type: "string" },
      cover_alt: { type: "string" },
      chapters: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["number", "title", "outline"],
          properties: { number: { type: "integer" }, title: { type: "string" }, outline: { type: "string" } },
        },
      },
    },
  },
};

export function chapterPrompt(bible: Bible, settings: GenerationSettings, number: number, previousSummaries: string[], previousEnding: string) {
  const chapter = bible.chapters.find((c) => c.number === number);
  return [
    {
      role: "system" as const,
      content: `Você é romancista brasileira e escreve novelinhas eróticas para adultos, em capítulos semanais.
Português do Brasil, prosa literária e envolvente, diálogos com travessão (—), parágrafos curtos para leitura no celular.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Bíblia da novelinha:
${JSON.stringify({ title: bible.title, setting: bible.setting, tone: bible.tone, characters: bible.characters.map((c) => ({ name: c.name, age: c.age, description: c.description })), chapters: bible.chapters }, null, 1)}

Intensidade: ${settings.intensity} — ${INTENSITY_GUIDE[settings.intensity]}
${previousSummaries.length ? `Resumo dos capítulos anteriores:\n${previousSummaries.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : "Este é o primeiro capítulo: apresente os personagens e o cenário."}
${previousEnding ? `Final do capítulo anterior (para continuidade):\n"""${previousEnding}"""` : ""}

Escreva o capítulo ${number} de ${settings.chapters}: "${chapter?.title ?? ""}".
Roteiro: ${chapter?.outline ?? ""}
${number === settings.chapters ? "É o último capítulo: feche o arco de forma satisfatória." : "Termine com um gancho que faça a pessoa voltar na próxima segunda."}

Devolva JSON com:
- "body": o capítulo com ${settings.wordsPerChapter - 150} a ${settings.wordsPerChapter + 150} palavras. Parágrafos separados por linha em branco. Use "---" sozinho numa linha para troca de cena e *itálico* para pensamentos. Não repita o título.
- "summary": resumo do que aconteceu, em 2 frases.
- "image_prompt": em INGLÊS, uma cena marcante e sugestiva deste capítulo para ilustração horizontal: personagens (use a aparência da bíblia), lugar, ação, luz. Sem nudez explícita e sem texto.
- "ambient_prompt": em INGLÊS, o som ambiente do lugar principal do capítulo, sem vozes nem música com letra (ex.: "quiet late-night bar ambience, soft jazz piano far away, glasses clinking, rain on window").`,
    },
  ];
}

export const chapterSchema = {
  name: "novelinha_capitulo",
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

/** Direção de arte das ilustrações de capítulo (horizontal, mesma linguagem das capas). */
export function sceneImagePrompt(scene: string, bible: Bible) {
  return [
    "Horizontal editorial illustration for a chapter of a romance novel, cinematic wide composition.",
    "Digital painting look, delicate expressive brushwork, refined details, characters with emotion and personality, intimate and narrative mood.",
    "Cinematic lighting, soft shadows, warm points of light. Palette of deep warm tones: wine, plum, burnt rose, amber, lilac.",
    "All characters are clearly adults. Tasteful and sensual, no explicit nudity. No text, no letters, no watermark.",
    `Characters: ${bible.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}.`,
    `Setting: ${bible.setting}.`,
    `Scene: ${scene}`,
  ].join("\n");
}
