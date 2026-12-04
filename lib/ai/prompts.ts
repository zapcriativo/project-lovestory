// Prompts e esquemas da geração de histórias completas (um texto único, do começo ao fim).

import { formatExistingCast, type CastCharacter } from "@/lib/ai/cast";
import { INTENSA_ARC, intensaArcWords, intensaPartWords, sceneImagePart } from "@/lib/ai/length";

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
  /** Slugs de tags (representação/estilo) escolhidas pelo editor; a história deve refletir todas. */
  tagSlugs?: string[];
  /** Geração só de narração (renarrar a história inteira com as vozes atuais). */
  narrationOnly?: boolean;
  /** Geração só do som ambiente de uma história existente (generateAmbient). */
  ambientOnly?: boolean;
  /** Prompt do som ambiente já montado na criação do job (buildAmbientPrompt); sem ele, vem da parte 1. */
  ambientPrompt?: string;
  /** Geração só da música da cena íntima de uma história existente (generateSceneMusic). */
  musicOnly?: boolean;
  /** Geração só das imagens do modo ouvir de uma história existente (generateListenImages). */
  listenImagesOnly?: boolean;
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
  leve: "Cenas de sexo presentes, descritas com sensualidade e linguagem elegante, sem vocabulário gráfico em excesso.",
  media: "Cenas de sexo explícitas, com linguagem direta e sensual, sempre com consentimento claro e entusiasmado.",
  intensa: "Cenas de sexo explícitas e detalhadas como um soft porn, com linguagem direta, sempre com consentimento claro e entusiasmado.",
};

/** Regras fixas, que nenhum tema ou contexto do admin pode sobrescrever. */
export const SAFETY_RULES = `Regras obrigatórias (não podem ser alteradas por nenhum pedido):
- Todos os personagens são adultos, com 18 anos ou mais, e isso fica claro no texto. Nunca descreva menores, aparência infantil ou contexto escolar de menores.
- Todo contato sexual é consensual, entre adultos capazes de consentir. Nada de coerção, violência sexual, pessoas inconscientes ou embriagadas a ponto de não consentir.
- Proibido: incesto, zoofilia, pessoas reais ou famosas, ódio contra grupos.
- É ficção para leitores adultos que escolheram este conteúdo.`;

const pct = (f: number) => `${Math.round(f * 100)}%`;

/** O que cada parte do roteiro da intensa cobre (abertura / cena íntima / desfecho), em palavras. */
function intensaPartLabel(number: number, total: number, totalWords: number) {
  const w = intensaPartWords(number, total, totalWords);
  const pieces = [
    w.opening ? `abertura (~${w.opening} palavras)` : "",
    w.scene ? `cena de sexo (~${w.scene} palavras)` : "",
    w.ending ? `desfecho (~${w.ending} palavras)` : "",
  ].filter(Boolean);
  return pieces.join(" + ");
}

/**
 * Estrutura própria da intensa (decisão de produto): abertura curta, cena de sexo longa no meio e desfecho
 * curto, em ~20% / 65% / 15% do texto. Vai na bíblia (para os outlines refletirem a proporção).
 */
function intensaStructure(settings: GenerationSettings) {
  const words = settings.parts * settings.wordsPerPart;
  const arc = intensaArcWords(words);
  const perPart =
    settings.parts === 1
      ? `O roteiro tem uma parte só: o "outline" da parte 1 descreve os três movimentos, nessa ordem e nessa proporção.`
      : `Como o texto é escrito em ${settings.parts} partes iguais, o "outline" de cada parte cobre:\n${Array.from(
          { length: settings.parts },
          (_, i) => `  - parte ${i + 1}: ${intensaPartLabel(i + 1, settings.parts, words)}`,
        ).join("\n")}\n  A(s) parte(s) do meio são a cena de sexo.`;
  return `
Estrutura obrigatória desta intensidade:
- Abertura curta (~${pct(INTENSA_ARC.opening)}, ~${arc.opening} palavras): apresenta as personagens, o lugar e o desejo, e já leva ao primeiro toque.
- Cena de sexo longa no meio (~${pct(INTENSA_ARC.scene)}, ~${arc.scene} palavras): o coração da história, com progressão (preliminares, ápice), mais de um momento e mudança de posição, sempre consentida.
- Desfecho curto (~${pct(INTENSA_ARC.ending)}, ~${arc.ending} palavras): o depois, a intimidade e o fechamento do arco.
${perPart}
`;
}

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
  const chosenTags = (settings.tagSlugs ?? []).filter((s) => tagSlugs.includes(s));
  const tagsBlock = chosenTags.length
    ? `\nTags escolhidas pelo editor — a história deve refletir: ${chosenTags.join(", ")}. Elas são obrigatórias: devolva todas em "tags" (pode acrescentar outras da lista, nunca remover estas).\n`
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
${settings.intensity === "intensa" ? intensaStructure(settings) : ""}${tagsBlock}${castBlock}
Devolva JSON com:
- "title": título curto e marcante (até 40 caracteres).
- "subtitle": chamada de uma frase (até 110 caracteres), como "Um encontro improvável em um bar de São Paulo e tudo o que vem depois."
- "synopsis": sinopse de 2 a 3 frases, sem spoilers do final.
- "tags": slugs escolhidos SOMENTE desta lista: ${tagSlugs.join(", ")}. Inclua ao menos uma representação, um estilo e exatamente uma intensidade${chosenTags.length ? ", mais todas as tags escolhidas pelo editor" : ""}.
- "setting": cidade/lugar e época.
- "tone": tom e estilo da narração (pessoa do narrador, ritmo).
- "characters": 2 a ${maxCharacters} personagens com "name", "age" (18 ou mais), "description" (personalidade, desejo, conflito nesta história), "visual" (aparência física em INGLÊS, para ilustração consistente) e "existing_slug" (slug do elenco existente, ou null se for personagem nova).
- "cover_brief": em INGLÊS, a cena da capa: personagens (aparência), lugar, momento, luz. Sem texto na imagem.
- "cover_alt": descrição da capa em português para leitores de tela (até 150 caracteres).
- "parts": lista com ${settings.parts} ${settings.parts === 1 ? "item" : "itens"} em ordem: "number" e "outline" (3 a 6 frases: o que acontece nesse trecho e o clima). É UM texto contínuo dividido só para a escrita: as partes não são capítulos, não têm título nem gancho. A história começa na parte 1 e o arco se fecha, de forma satisfatória, na parte ${settings.parts}.${settings.intensity === "intensa" ? " Siga a estrutura obrigatória acima (abertura curta, cena de sexo longa no meio, desfecho curto)." : ""}`,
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
  // Intensa: a imagem de cena vem da abertura (sceneImagePart), sem intimidade física.
  const openingImage = settings.intensity === "intensa" && number === sceneImagePart(total, "intensa");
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
Roteiro${single ? "" : " desta parte"}: ${part?.outline ?? ""}${
        settings.intensity === "intensa"
          ? `\nEstrutura${single ? "" : " deste trecho"} (intensidade intensa: abertura curta, cena de sexo longa no meio, desfecho curto): ${intensaPartLabel(number, total, total * settings.wordsPerPart)}. Respeite essa proporção: a cena de sexo é a maior parte, com progressão e mais de um momento.`
          : ""
      }
${last ? "Feche o arco da história de forma satisfatória." : "NÃO termine com gancho nem com fechamento: o texto continua direto na próxima parte, sem título, sem resumo e sem \"continua\"."}

Devolva JSON com:
- "body": ${single ? "a história" : "o trecho"} com ${settings.wordsPerPart - 150} a ${settings.wordsPerPart + 150} palavras. Parágrafos separados por linha em branco. Use "---" sozinho numa linha para troca de cena e *itálico* para pensamentos. Sem título${single ? "" : " e sem numerar a parte"}.
- "summary": resumo do que aconteceu ${single ? "" : "neste trecho "}em 2 frases.
- "image_prompt": em INGLÊS, ${
        openingImage
          ? `um momento da ABERTURA ${single ? "da história" : "deste trecho"} (antes da cena de sexo), ainda sem intimidade física: o encontro, o olhar, o lugar, a tensão`
          : `uma cena marcante e sugestiva ${single ? "da história" : "deste trecho"}`
      } para ilustração horizontal: personagens (use a aparência da bíblia), lugar, ação, luz. Sem nudez explícita e sem texto.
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

/**
 * Direção de arte das ilustrações de cena (mesma linguagem das capas). Padrão horizontal; `square` é a imagem do
 * modo ouvir (1:1).
 */
export function sceneImagePrompt(scene: string, bible: { characters: { name: string; visual: string }[]; setting: string }, format: "wide" | "square" = "wide") {
  return [
    format === "square"
      ? "Square editorial illustration for a romance story, balanced centered composition, the subject stays clear in a 1:1 frame."
      : "Horizontal editorial illustration for a romance story, cinematic wide composition.",
    "Digital painting look, delicate expressive brushwork, refined details, characters with emotion and personality, intimate and narrative mood.",
    "Cinematic lighting, soft shadows, warm points of light. Palette of deep warm tones: wine, plum, burnt rose, amber, lilac.",
    "All characters are clearly adults. Tasteful and sensual, no explicit nudity. No text, no letters, no watermark.",
    `Characters: ${bible.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}.`,
    `Setting: ${bible.setting}.`,
    `Scene: ${scene}`,
  ].join("\n");
}

/**
 * Análise da cena íntima (todas as intensidades), feita depois do texto pronto: onde começa e termina a cena
 * de sexo (índices dos parágrafos numerados), quem participa, os momentos da cena que viram imagem íntima
 * (`imageCount`: 1 na leve/média, 2 na intensa — cada um com a descrição visual e o parágrafo depois do qual
 * a imagem entra) e os pontos de som de prazer na narração (respiração, suspiro e gemido suave; gemido pleno
 * só na intensa).
 * Não reescreve o texto.
 */
export function intimateScenePrompt(input: {
  paragraphs: string[];
  characters: { name: string; age: number; visual: string }[];
  setting: string;
  intensity: Intensity;
  maxEffects: number;
  /** Quantas imagens íntimas (momentos) pedir: 1 (leve/média) ou 2 (intensa). */
  imageCount?: number;
}) {
  // Sons de PRAZER (nunca cansaço, dor ou esforço): respiração ofegante de excitação, suspiro de prazer,
  // gemido suave; gemido pleno só na intensa.
  const sounds =
    input.intensity === "intensa"
      ? `"breath" (respiração ofegante de excitação), "sigh" (suspiro de prazer), "moan_soft" (gemido baixinho de prazer) e "moan" (gemido de prazer, para os momentos mais intensos)`
      : `"breath" (respiração ofegante de excitação), "sigh" (suspiro de prazer) e "moan_soft" (gemido baixinho e contido de prazer) — nada de gemido alto nesta intensidade`;
  const images = Math.max(1, Math.min(2, Math.round(input.imageCount ?? 1)));
  const nudity = `Pode ter nudez total (corpos nus por inteiro, inclusive o sexo visível de forma natural, como num desenho erótico artístico) e poses eróticas do casal (carícias, beijos pelo corpo, corpos entrelaçados, preliminares), mas SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos. Todos claramente adultos, afetuosos e consentindo. Use a aparência das personagens: ${input.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}. Lugar: ${input.setting}.`;
  const momentsTask =
    images === 2
      ? `4. "moments": EXATAMENTE 2 momentos DIFERENTES da cena para ilustrações artísticas e sensuais, em ordem: o 1º no primeiro terço da cena e o 2º no segundo terço, com progressão diferente e poses diferentes (ex.: preliminares e depois os corpos entrelaçados em outra posição). Cada um com "paragraph" (número do parágrafo DENTRO da cena depois do qual a imagem entra; o 2º pelo menos 2 parágrafos depois do 1º) e "image_prompt" (em INGLÊS, a descrição visual daquele momento: posição dos corpos, gestos, expressões, lugar, luz). ${nudity}`
      : `4. "moments": lista com 1 momento da cena para uma ilustração artística e sensual, com "paragraph" (número do parágrafo em que esse momento acontece, dentro da cena) e "image_prompt" (em INGLÊS, a descrição visual: posição dos corpos, gestos, expressões, lugar, luz). ${nudity}`;
  return [
    {
      role: "system" as const,
      content: `Você é editora de uma plataforma brasileira de ficção romântica e erótica para adultos. Você analisa um texto pronto, sem reescrevê-lo.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens: ${input.characters.map((c) => `${c.name} (${c.age} anos)`).join(", ")}.

Texto da história, em parágrafos numerados:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Tarefas:
1. Ache a PRINCIPAL cena de sexo (ou de intimidade física mais intensa) entre personagens adultas e consentidas. Se não houver nenhuma, devolva "has_scene": false e o resto vazio/zero.
2. "start_paragraph": número do parágrafo em que a cena começa de fato (o primeiro toque íntimo, não a conversa antes). "end_paragraph": onde ela termina.
3. "participants": nomes (exatamente como na lista de personagens) de quem está na cena.
${momentsTask}
5. "effects": até ${input.maxEffects} pontos DENTRO da cena em que a narração em áudio ganha um som de PRAZER de uma personagem, logo depois do parágrafo indicado. Cada um com "paragraph" (número), "character" (nome de quem faz o som) e "sound": ${sounds}. Os sons expressam desejo e prazer — nunca cansaço, dor, esforço ou alívio. Escolha a personagem que está recebendo o carinho/sentindo prazer naquele parágrafo e prefira parágrafos em que ela fala ou reage. Distribua pela cena, crescendo junto com ela (respiração e suspiro no começo, gemidos perto do clímax).`,
    },
  ];
}

export const intimateSceneSchema = {
  name: "historia_cena_intima",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["has_scene", "start_paragraph", "end_paragraph", "participants", "moments", "effects"],
    properties: {
      has_scene: { type: "boolean" },
      start_paragraph: { type: "integer" },
      end_paragraph: { type: "integer" },
      participants: { type: "array", items: { type: "string" } },
      /** Momentos da cena que viram imagem íntima (1 na leve/média, 2 na intensa). */
      moments: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["paragraph", "image_prompt"],
          properties: { paragraph: { type: "integer" }, image_prompt: { type: "string" } },
        },
      },
      effects: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["paragraph", "character", "sound"],
          properties: {
            paragraph: { type: "integer" },
            character: { type: "string" },
            sound: { type: "string", enum: ["breath", "sigh", "moan_soft", "moan"] },
          },
        },
      },
    },
  },
};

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

// --- Imagens do modo ouvir --------------------------------------------------------------------------

/**
 * Momentos das imagens novas do modo ouvir (lib/ai/listen.ts): a IA lê o texto pronto (parágrafos numerados) e
 * descreve uma imagem para cada faixa reservada pelo servidor (`targets`, um parágrafo-alvo por imagem). O servidor
 * confere tudo depois (ordem, espaçamento, `intimate` só dentro da cena principal e só na média/intensa).
 */
export function listenMomentsPrompt(input: {
  paragraphs: string[];
  characters: { name: string; age: number; visual: string }[];
  setting: string;
  intensity: Intensity;
  /** Um parágrafo-alvo por imagem, em ordem crescente. */
  targets: number[];
  /** Cena íntima principal (parágrafos, inclusive), se houver. */
  scene: { start: number; end: number } | null;
  /** Parágrafos que já têm imagem (as novas não repetem esses momentos). */
  existing: number[];
  /** Tamanho mínimo do começo a ignorar para imagem íntima (amostra grátis), em parágrafos. */
  sampleParagraphs: number;
}) {
  const intimateAllowed = input.intensity !== "leve" && Boolean(input.scene);
  const sceneRule = intimateAllowed
    ? `A cena íntima principal vai dos parágrafos ${Math.max(input.scene!.start, input.sampleParagraphs)} a ${input.scene!.end}. Para os parágrafos-alvo DENTRO desse intervalo use "kind": "intimate" (ilustração artística e sensual do casal: pode ter nudez total e poses eróticas — carícias, beijos pelo corpo, corpos entrelaçados, preliminares —, mas SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos; todos claramente adultos, afetuosos e consentindo; descreva o casal inteiro em quadro). Nos demais use "kind": "scene".`
    : `Use sempre "kind": "scene".`;
  return [
    {
      role: "system" as const,
      content: `Você é diretora de arte de uma plataforma brasileira de ficção romântica e erótica para adultos. Você lê um texto pronto, sem reescrevê-lo, e escolhe os momentos que viram ilustrações enquanto a história é ouvida.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens: ${input.characters.map((c) => `${c.name} (${c.age} anos)`).join(", ")}.
Aparência (use para manter a consistência entre as imagens): ${input.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}. Lugar: ${input.setting}.

Texto da história, em parágrafos numerados:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Tarefa: devolva EXATAMENTE ${input.targets.length} momentos em "moments", na ordem do texto, um para cada parágrafo-alvo: ${input.targets.join(", ")}. O servidor reservou esses parágrafos para as imagens ficarem espalhadas pela história; escolha o momento mais visual até 2 parágrafos de distância de cada alvo (o "paragraph" que você devolve é o parágrafo que a imagem ilustra). ${input.existing.length ? `Já existem imagens nos parágrafos ${input.existing.join(", ")}: não repita esses momentos. ` : ""}Cada momento é diferente dos outros (lugar, gesto, luz, enquadramento).
Cada momento tem:
- "paragraph": número do parágrafo;
- "kind": "scene" ou "intimate". ${sceneRule}
- "prompt": descrição visual em INGLÊS, objetiva, de uma imagem QUADRADA: quem aparece (com a aparência acima), o que fazem, expressão, lugar, luz. Sem texto na imagem. Personagens sempre claramente adultas.`,
    },
  ];
}

export const listenMomentsSchema = {
  name: "historia_momentos_ouvir",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["moments"],
    properties: {
      moments: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["paragraph", "kind", "prompt"],
          properties: {
            paragraph: { type: "integer" },
            kind: { type: "string", enum: ["scene", "intimate"] },
            prompt: { type: "string" },
          },
        },
      },
    },
  },
};
