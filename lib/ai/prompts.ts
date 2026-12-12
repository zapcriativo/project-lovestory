// Prompts e esquemas da geração de histórias completas (um texto único, do começo ao fim).

import { formatExistingCast, type CastCharacter } from "@/lib/ai/cast";
import { INTENSA_ARC, intensaArcWords, intensaPartWords, sceneImagePart } from "@/lib/ai/length";
import { INTIMATE_POSES, poseCatalogText } from "@/lib/ai/poses";
import { isMenage, menageBibleBlock, menagePartBlock } from "@/lib/ai/menage";
import { appearanceVarietyBlock, ethnicityBlock } from "@/lib/ai/ethnicity";
import { actsForPart, actsIdList, actsPromptList, getAct, MAX_ACTS, posesForAct } from "@/lib/ai/acts";
import { sanitizeIntimateField, sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";
import { DESIRE_GAZE, GOUACHE_STYLE, NATURAL_IMPERFECTION, SCENE_LIGHT, compositionSentence, paletteSentence } from "@/lib/ai/art-direction";
import { languageProfile, type LanguageProfile } from "@/lib/ai/languages";
import { eraBlock, eraImageClause, isPeriodEra, type AudienceMinAge, type Era } from "@/lib/eras";
import type { CoverStyle, CoverStyleChoice } from "@/lib/ai/cover-style";

export type Intensity = "leve" | "media" | "intensa";

/** Pessoa do texto: "third" (padrão) ou "first" (contada por uma personagem). */
export type PointOfView = "third" | "first";
/** Formato: "story" (padrão) ou "anonymous" (conto anônimo enviado: sempre 1ª pessoa, com assinatura). */
export type StoryFormat = "story" | "anonymous";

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
  /**
   * Etnia/fisionomia e cabelo das personagens NOVAS escolhidos pelo editor (ids de lib/ai/ethnicity.ts, normalizados).
   * Só entram no prompt da bíblia (`ethnicityBlock`); a action NÃO grava com elenco existente (castIds). Não é concatenado ao
   * `context` do job. Ausente = só a regra padrão de variedade de aparência.
   */
  ethnicities?: string[];
  /** Categorias (temas) escolhidas pelo editor: só ligam a história rascunho às categorias (story_categories); os prompts não mudam. */
  categoryIds?: string[];
  /**
   * Atos e posições da cena íntima, em ordem (ids de lib/ai/acts.ts): a cena do texto os percorre nessa ordem e as
   * imagens íntimas combinam com eles. Ausente (jobs antigos e gerações só de mídia): sem atos definidos.
   */
  acts?: string[];
  /**
   * Paleta / direção de arte da história (inglês, opcional), vinda do formulário: usada como está nas imagens (ex.: para
   * manter a paleta numa série). Vazia, a IA deriva da bíblia (lugar e clima) e grava em `stories.art_direction`.
   */
  artDirection?: string;
  /** Ponto de vista do texto (padrão "third"). "anonymous" força "first". Grava `stories.point_of_view`. */
  pointOfView?: PointOfView;
  /** Personagem do elenco que narra em 1ª pessoa (uuid); ausente = a IA escolhe na bíblia, entre as personagens. */
  narratorId?: string;
  /** Época do cenário (lib/eras.ts; padrão "contemporary"). Grava `stories.era`; entra na bíblia e em toda parte (`eraBlock`) e nas imagens. */
  era?: Era;
  /** Público-alvo (30, 40 ou 50; ausente = todos os adultos). Grava `stories.audience_min_age`; entra no `eraBlock`. */
  audienceMinAge?: AudienceMinAge;
  /**
   * Estilo da capa (lib/ai/cover-style.ts). Do formulário: "auto" (padrão) | "sensual" | "romantic"; `createGenerationJob`
   * resolve "auto" (hash do id da história; ~35% sensual em média/intensa, nunca em leve) e grava o valor CONCRETO aqui e em
   * `stories.cover_style`. Ausente (jobs antigos) = "romantic".
   */
  coverStyle?: CoverStyleChoice;
  /** Formato (padrão "story"). "anonymous": conto enviado por alguém anônimo, 1ª pessoa, assinatura "Nome - Cidade". */
  format?: StoryFormat;
  /** Idioma do texto ORIGINAL (código de `languages`; padrão pt-BR). Grava `stories.original_language`. */
  language?: string;
  /** Nome do idioma como cadastrado (em português), para os prompts de um idioma sem perfil embutido. */
  languageName?: string;
  /** Idiomas extras gerados no mesmo job (tradução do texto e dos metadados; a narração só com `translateNarration`). */
  translateTo?: string[];
  /** Narra também as traduções (padrão do formulário: igual a `narration`). */
  translateNarration?: boolean;
  /** Job só de traduções de uma história existente (createTranslationJob). */
  translationOnly?: boolean;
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
  /**
   * Com `listenImagesOnly`: em vez de ACRESCENTAR imagens, REFAZ todas as imagens da história (modo ouvir, cena e íntimas)
   * pelo mesmo caminho da geração, trocando o arquivo de cada `story_assets` (regenerateAllListenImages).
   * `instruction` = pedido opcional do admin, comum a todas ("" = nenhum).
   */
  regenerateImages?: { instruction: string };
  /**
   * Job que reescreve o texto do ORIGINAL de uma história existente (regenerateStoryText): bíblia + partes com o elenco atual;
   * só grava `story_contents.body` ao fim (o anterior vai para `story_text_backups`). `instruction` = pedido extra do admin ("" = nenhum).
   */
  regenerateText?: { instruction: string };
  /** Com `regenerateText`: o elenco mudou desde a geração anterior (vira aviso no fim do job). */
  castChanged?: boolean;
};

export type Bible = {
  title: string;
  subtitle: string;
  synopsis: string;
  tags: string[];
  setting: string;
  tone: string;
  /** Quem narra em 1ª pessoa: nome EXATO de uma personagem de `characters`; "" (ou ausente) em 3ª pessoa. */
  narrator?: string;
  /** Assinatura do conto anônimo (nome fictício + cidade do cenário); "" fora do anônimo. NÃO entra no texto. */
  signature?: { name: string; city: string };
  /**
   * Paleta / direção de arte das imagens da história (inglês): cores com nome de pigmento e a luz do lugar, derivadas do
   * cenário e do clima. Ausente em bíblias antigas (as imagens caem na paleta antiga).
   */
  art_direction?: string;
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
  /** Personagens que aparecem na ilustração (nomes da bíblia). Ausente em partes antigas. */
  image_cast?: string[];
  /** Figurino de cada personagem presente, em inglês, conforme a passagem. Ausente em partes antigas. */
  image_outfit?: string;
  /** Lugar exato, hora do dia e luz do momento ilustrado, em inglês. Ausente em partes antigas. */
  image_place?: string;
  /** Objetos concretos da passagem ilustrada, em inglês (caderno, faiança, vapor nos canos…). Ausente em partes antigas. */
  image_props?: string;
  /** Cor e luz dominante do momento ilustrado (hora do dia, luz e cor), em inglês. Ausente em partes antigas. */
  image_mood_light?: string;
};

const PT_PROFILE = languageProfile("pt-BR");

/** Perfil do idioma de escrita da geração (padrão pt-BR; idioma sem perfil embutido usa o nome cadastrado). */
export function settingsLanguage(settings: Pick<GenerationSettings, "language" | "languageName">): LanguageProfile {
  return languageProfile(settings.language, { name: settings.languageName });
}

const INTENSITY_GUIDE: Record<Intensity, string> = {
  leve: "Cenas de sexo presentes, mas sensuais e sugestivas: os momentos mais íntimos ficam insinuados (elipse, corte de cena), com linguagem elegante; pode dizer que ele penetrou nela (\"penetrou\", \"me penetrou\", \"entrou nela\"), sem baixo calão e sem termos anatômicos crus.",
  media: "Cenas de sexo explícitas com moderação: o que acontece é descrito com clareza e sensualidade, em vocabulário direto porém polido (\"penetrou\"), sem palavrões pesados, sempre com consentimento claro e entusiasmado.",
  intensa: "Cenas de sexo explícitas e detalhadas, em linguagem direta e crua do português do Brasil (\"meteu\", \"começou a foder ela\", \"me fodeu\"), com baixo calão moderado, sempre com consentimento claro e entusiasmado.",
};

/**
 * Guia da intensidade no idioma de escrita (mesma gradação nos idiomas: intensa explícita e direta, média polida, leve só
 * insinuada). No pt-BR é exatamente INTENSITY_GUIDE.
 */
export function intensityGuide(intensity: Intensity, profile: LanguageProfile = PT_PROFILE): string {
  if (intensity !== "intensa" || profile.code === "pt-BR") return INTENSITY_GUIDE[intensity];
  return INTENSITY_GUIDE.intensa.replace("em linguagem direta e coloquial do português do Brasil", `em linguagem direta e coloquial, em ${profile.writing}`);
}

/**
 * Estilo do TEXTO da cena íntima por intensidade (vocabulário e nível de detalhe). Só o texto ganha detalhe: as
 * imagens seguem sanitizadas (lib/venice/intimate-prompt.ts) e nunca recebem este vocabulário. Nenhum item enfraquece
 * as SAFETY_RULES: só adultos, consentimento claro e entusiasmado, sem coerção.
 */
export function sceneStyleFor(intensity: Intensity, profile: LanguageProfile = PT_PROFILE): string {
  const leve = profile.vocabulary.leve ? `(ex.: ${profile.vocabulary.leve})` : "(use o equivalente natural e elegante nesse idioma)";
  const media = profile.vocabulary.media ? `(${profile.vocabulary.media})` : "(use o equivalente natural e polido nesse idioma)";
  const intensa = profile.vocabulary.intensa ? `(ex.: ${profile.vocabulary.intensa})` : "(use o equivalente natural e direto nesse idioma)";
  const pov = (third: string, first: string) =>
    `Concorde com o ponto de vista do texto: em 3ª pessoa, ${third}; em 1ª pessoa (a narradora é quem participa), ${first}${profile.code === "pt-BR" ? "" : " (exemplos em português: use o equivalente em " + profile.writing + ")"}.`;
  if (intensity === "leve") {
    return `Estilo da cena íntima (leve): sensual e sugestivo. Beijos, toques, pele, respiração, olhares; os momentos mais íntimos ficam INSINUADOS (elipse, corte de cena, "a noite seguiu"), sem descrever o ato sexual em detalhe. Pode dizer que ele penetrou nela, de forma simples e elegante ${leve}. Sem baixo calão e sem termos anatômicos diretos (nada de nomes crus dos órgãos). ${pov('"ele penetrou nela", "ele entrou nela"', '"ele me penetrou", "ele entrou em mim"')}`;
  }
  if (intensity === "media") {
    return `Estilo da cena íntima (média): sensual e explícito com moderação. Descreva com clareza o que cada um faz com o outro, com sensorialidade e emoção, em vocabulário direto porém polido ${media}, sem palavrões pesados. ${pov('"ele a penetrou", "ele entrou nela devagar"', '"ele me penetrou", "ele entrou em mim devagar"')}`;
  }
  return `Estilo da cena íntima (intensa): sexo explícito, direto e CRU, descrito com clareza e sem rodeios, em ${profile.writing} coloquial, com baixo calão MODERADO na narração ${intensa}. Para o pênis, ALTERNE os termos da lista (em pt-BR: "rola", "pau" e "pica"); varie, nunca repita o mesmo termo em frases seguidas. ${pov('"ele meteu nela", "começou a foder ela", "ele a fodeu com força"', '"ele me fodeu", "ele meteu em mim", "ele me penetrou fundo"')} O palavrão expressa tesão e entrega, nunca desprezo: sem xingamento humilhante e sem exagero. Descreva atos concretos: quem faz o quê, em quem, onde e como. Exemplos do nível de detalhe (use os nomes e os corpos das personagens da história, não estes): "ele abre as pernas dela e começa a chupá-la"; "ele a coloca de quatro, segura o cabelo dela e começa a meter nela com força". A cena segue uma sequência: preliminares → os atos escolhidos, um de cada vez → ritmo e mudança de posição → clímax dos dois. Mantenha sensorialidade (calor, suor, cheiro, pele) e emoção (desejo, entrega, cumplicidade). Os sons e as falas de prazer são NARRADOS ("ela gemia bem alto", "sussurrou, tremendo de tesão"), nunca escritos como onomatopeia ("Ahh", "Hmm").`;
}

/** Estilo da cena íntima em pt-BR (o padrão histórico; os demais idiomas: sceneStyleFor). */
export const SCENE_STYLE: Record<Intensity, string> = {
  leve: sceneStyleFor("leve"),
  media: sceneStyleFor("media"),
  intensa: sceneStyleFor("intensa"),
};

/** Consentimento em toda cena íntima (repetido junto dos atos; reforça as SAFETY_RULES, nunca as substitui). */
export const ACTS_CONSENT = `Consentimento claro e entusiasmado o tempo todo: quem recebe aceita, pede e incentiva ("assim", "mais", "não para"); "com força" só quando a outra pessoa quer e pediu, entre adultos. Nada de coerção, humilhação não combinada ou violência.`;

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
- Cena de sexo longa no meio (~${pct(INTENSA_ARC.scene)}, ~${arc.scene} palavras): o coração da história, com progressão (preliminares, os atos escolhidos na ordem, mudança de posição e clímax), sempre consentida.
- Desfecho curto (~${pct(INTENSA_ARC.ending)}, ~${arc.ending} palavras): o depois, a intimidade e o fechamento do arco.
${perPart}
`;
}

const EDITOR_ROLE = `Você é editora-chefe de uma plataforma brasileira de histórias românticas e eróticas para maiores de 18 anos.
Cada história é completa (começo, meio e fim) e é lida ou ouvida de uma vez, com narração em áudio.`;

/**
 * Cenário em cidade real e famosa (decisão de produto: as histórias serão traduzidas e cidades conhecidas
 * no mundo todo se traduzem e se localizam melhor). Vale para a bíblia e para a escrita das partes.
 */
export const CITY_RULE = `Cenário: a história acontece em uma CIDADE REAL, de fama internacional (ex.: Paris, Roma, Lisboa, Nova York, Rio de Janeiro, Buenos Aires, Tóquio), citada pelo NOME no texto e em "setting". Bairros, pontos conhecidos, ruas e comidas reais da cidade dão cor local. Se o Contexto do editor já citar uma cidade, RESPEITE a do editor (não troque, mesmo que seja menos famosa). Se não citar nenhuma, escolha uma cidade famosa coerente com os personagens (origem, língua, clima), nunca uma cidade genérica ("uma cidade grande") nem inventada. Prefira expressões claras a gírias regionais muito fechadas e a trocadilhos locais em excesso, para o texto traduzir bem (sem proibir: só não abuse). Cidade real é permitido; pessoas reais, marcas pessoais e estabelecimentos reais identificáveis como protagonistas não.`;

/** Regra do cenário, com o nome da cidade escrito como se escreve no idioma da história. */
export function cityRuleFor(profile: LanguageProfile = PT_PROFILE): string {
  return profile.code === "pt-BR" ? CITY_RULE : `${CITY_RULE} Escreva o nome da cidade e dos lugares como se escrevem em ${profile.writing}.`;
}

/** O texto é contado em 1ª pessoa? (formato anônimo sempre é.) */
export function isFirstPerson(settings: Pick<GenerationSettings, "pointOfView" | "format">): boolean {
  return settings.format === "anonymous" || settings.pointOfView === "first";
}

export function isAnonymousFormat(settings: Pick<GenerationSettings, "format">): boolean {
  return settings.format === "anonymous";
}

/**
 * Voz de relato de gente comum (dez/2026): a 1ª pessoa soa como alguém escrevendo uma carta/e-mail para um site, não como
 * texto literário nem "cara de IA". Por idioma: marcas de fala, abertura de exemplo e clichês proibidos. Só vale em 1ª pessoa
 * (a 3ª pessoa não usa). Não mexe em explicitude, atos nem SAFETY_RULES.
 */
export const PLAIN_VOICE: Record<string, { fillers: string; opening: string; banned: string }> = {
  "pt-BR": {
    fillers: `"aí", "tipo", "sei lá", "confesso que", "né", "então", "olha", "enfim"`,
    opening: `"Oi, vou contar uma coisa que aconteceu comigo..."`,
    banned: `"meu coração disparou", "o ar entre nós", "eletricidade", "choque elétrico", "turbilhão", "sinfonia", "dança" como metáfora, "o tempo parou", "ondas de prazer", "o mundo desapareceu"`,
  },
  en: {
    fillers: `"so", "like", "I mean", "honestly", "I don't know", "anyway", "I have to admit"`,
    opening: `"Hi, I wanted to tell you about something that happened to me..."`,
    banned: `"my heart raced", "the air between us", "electricity", "a jolt of electricity", "whirlwind", "symphony", "dance" as a metaphor, "time stood still", "waves of pleasure", "the world faded away"`,
  },
  es: {
    fillers: `"o sea", "como que", "no sé", "bueno", "la verdad", "te juro", "total"`,
    opening: `"Hola, quería contarles algo que me pasó..."`,
    banned: `"mi corazón se aceleró", "el aire entre nosotros", "electricidad", "descarga eléctrica", "torbellino", "sinfonía", "baile" como metáfora, "el tiempo se detuvo", "oleadas de placer", "el mundo desapareció"`,
  },
  fr: {
    fillers: `"enfin", "genre", "du coup", "je ne sais pas", "franchement", "bref", "j'avoue"`,
    opening: `"Bonjour, je voulais vous raconter quelque chose qui m'est arrivé..."`,
    banned: `"mon cœur s'est emballé", "l'air entre nous", "électricité", "décharge électrique", "tourbillon", "symphonie", "danse" comme métaphore, "le temps s'est arrêté", "vagues de plaisir", "le monde a disparu"`,
  },
};

/** Bloco de voz comum: forte no conto anônimo, mais leve na 1ª pessoa em geral. Escrito em pt; os exemplos seguem o idioma. */
export function plainVoiceBlock(settings: Pick<GenerationSettings, "language" | "languageName" | "format" | "pointOfView">): string {
  const lang = settingsLanguage(settings);
  const v = PLAIN_VOICE[lang.code] ?? PLAIN_VOICE.en;
  const banned = `PROIBIDO (cara de texto gerado por IA): clichês e frases feitas como ${v.banned}; listas de três adjetivos; frase de efeito ou "frase de impacto" no fim de parágrafo; metáforas e comparações rebuscadas; tom poético ou de romance. Prefira o fato concreto ao enfeite.`;
  if (isAnonymousFormat(settings)) {
    return `Voz (muito importante): escreva como uma PESSOA COMUM contando por e-mail ou carta, sem experiência de escrita, em ${lang.writing}. Palavras do dia a dia, frases curtas e simples, às vezes meio atrapalhadas, repetindo palavra ou voltando atrás ("quer dizer..."). Use marcas de fala naturais com moderação (${v.fillers}). A abertura situa o relato como mensagem enviada (ex.: ${v.opening}). Traga detalhes concretos e banais: a roupa, a música que tocava, uma bobagem que falaram, o que comeram ou beberam. O final é natural, sem moral da história nem lição. ${banned} Isto muda só a voz: o nível de explicitude e as demais regras continuam iguais.`;
  }
  return `Voz: na 1ª pessoa, soe como uma pessoa real contando, com palavras do dia a dia e frases simples, sem floreio literário (marcas de fala só quando couberem: ${v.fillers}). ${banned} Isto muda só a voz: o nível de explicitude e as demais regras continuam iguais.`;
}

/**
 * Bloco do ponto de vista (vazio em 3ª pessoa/história: os prompts de sempre não mudam). Entra na bíblia e em TODA parte
 * (cada parte é uma chamada separada, então repete a regra). `narratorName` = quem narra (vazio na bíblia sem escolha:
 * a IA escolhe entre as personagens). `part` = a parte sendo escrita (abertura/fecho do conto anônimo).
 * Não muda o nível de explicitude, os atos nem as regras de segurança: só a VOZ do texto.
 */
export function povBlock(
  settings: Pick<GenerationSettings, "pointOfView" | "format" | "language" | "languageName">,
  narratorName?: string | null,
  where: { part?: { number: number; total: number } } = {},
): string {
  if (!isFirstPerson(settings)) return "";
  const lang = settingsLanguage(settings);
  const anon = isAnonymousFormat(settings);
  const who = narratorName?.trim();
  const voice = plainVoiceBlock(settings);
  const lines = [
    `Ponto de vista: PRIMEIRA PESSOA. ${who ? `Quem conta a história é ${who}, uma das personagens (adulta), no "${lang.firstPerson.pronoun}" (1ª pessoa em ${lang.writing})` : `Quem conta a história é UMA das personagens, adulta (veja "narrator" abaixo), no "${lang.firstPerson.pronoun}" (1ª pessoa em ${lang.writing})`}: a narração usa sempre a 1ª pessoa e NUNCA troca de pessoa nem passa para a 3ª pessoa no meio do texto, nem nas cenas íntimas. As outras personagens aparecem pelo nome e pelas falas. Só se sabe o que a narradora vê, ouve, sente e pensa (o que as outras sentem, ela deduz pelo corpo e pelas falas). As falas são narradas na 1ª pessoa, embutidas na frase (ex.: "Cheguei e disse oi pra ele, que me respondeu que sentia saudade"), sem linhas de diálogo. Isto muda só a voz do texto: a intensidade, os atos e todas as regras acima continuam iguais.`,
  ];
  if (anon) {
    lines.push(
      `Formato: CONTO ANÔNIMO ENVIADO, escrito como o relato que alguém manda de forma anônima, em tom confessional: a abertura é de quem conta se apresentando (quem é, a situação, por que está contando), a linguagem é coloquial e próxima, os parágrafos são curtos, com interjeições curtas ("ai, meu Deus", "juro", "nossa") e comentários diretos a quem lê, e o fecho é pessoal (como se sente, o que ficou). É FICÇÃO: nunca afirme nem sugira que o relato é verídico, real ou "aconteceu de verdade". Quem conta é um pseudônimo fictício e adulto. A assinatura (nome e cidade) NÃO entra no texto: é um campo separado.`,
    );
  }
  lines.push(voice);
  const p = where.part;
  if (p) {
    if (anon && p.number === 1) lines.push(`Esta parte abre o conto: comece com a abertura confessional (quem conta se apresenta e diz por que está contando), já situando a cidade e as personagens.`);
    if (anon && p.number === p.total) lines.push(`Esta parte fecha o conto: termine com um fecho pessoal de quem conta (o que ficou, como se sente agora), em 1ª pessoa, sem assinatura e sem moral da história.`);
  } else {
    lines.push(
      `Na bíblia: planeje do ponto de vista de quem narra (o roteiro de cada parte diz o que ELA vive e percebe) e devolva${who ? "" : " também"} "narrator"${who ? ` (exatamente "${who}")` : `: o nome EXATO de uma das personagens de "characters" (decida a que melhor conta essa história; ex.: quem observa, quem confessa)`}, e "signature".${
        anon
          ? ` "title", "subtitle" e "synopsis" também são confessionais, na 1ª pessoa de quem conta (sem entregar o final). "signature": { "name": o nome com que quem enviou assina (um primeiro nome fictício, pode ser o da própria narradora ou um apelido; nunca o nome de uma pessoa real), "city": a cidade do cenário, como no "setting" }. "tone" descreve a voz confessional de quem conta.`
          : ` "signature": { "name": "", "city": "" } (vazios: esta não é um conto anônimo). "tone" descreve a voz de quem conta.`
      }`,
    );
  }
  return lines.join("\n");
}

/**
 * Falas narradas (dez/2026, narradora única): o áudio tem UMA voz só, então o texto das histórias novas não tem linhas de
 * diálogo. Tudo é contado pela narradora; as falas são curtas, raras e embutidas na frase; gemidos e sons nunca viram
 * onomatopeia. Entra na bíblia e em TODA parte (cada parte é uma chamada separada), em qualquer idioma e em 3ª e 1ª pessoa.
 * Histórias existentes não mudam; a tradução segue a mesma regra no idioma de destino.
 */
const NARRATED_SPEECH: Record<string, { third: string; first: string; sounds: string; bad: string }> = {
  "pt-BR": {
    third: `"Larissa chegou e disse oi ao João, que respondeu que sentia saudade"`,
    first: `"Cheguei e disse oi pra ele, que me respondeu que sentia saudade"`,
    sounds: `"Larissa gemia bem alto", "ela sussurrava, tremendo de tesão"`,
    bad: `"— Ahh... hmm...", "— Vem — disse ele."`,
  },
  en: {
    third: `"Larissa arrived and said hi to João, who answered that he had missed her"`,
    first: `"I arrived and said hi to him, and he answered that he had missed me"`,
    sounds: `"Larissa moaned loudly", "she whispered, trembling with desire"`,
    bad: `"“Ahh… mmm…”", "“Come here,” he said."`,
  },
  es: {
    third: `"Larissa llegó y le dijo hola a João, que respondió que la extrañaba"`,
    first: `"Llegué y le dije hola, y él me respondió que me extrañaba"`,
    sounds: `"Larissa gemía muy fuerte", "susurraba, temblando de deseo"`,
    bad: `"—Ahh… mmm…", "—Ven —dijo él."`,
  },
  fr: {
    third: `"Larissa arriva et dit bonjour à João, qui répondit qu'elle lui avait manqué"`,
    first: `"Je suis arrivée et je lui ai dit bonjour, et il m'a répondu que je lui avais manqué"`,
    sounds: `"Larissa gémissait très fort", "elle chuchotait, tremblante de désir"`,
    bad: `"« Ahh… mmm… »", "« Viens », dit-il."`,
  },
};

export function narratedSpeechBlock(settings: Pick<GenerationSettings, "language" | "languageName" | "pointOfView" | "format">): string {
  const lang = settingsLanguage(settings);
  const ex = NARRATED_SPEECH[lang.code] ?? NARRATED_SPEECH.en;
  const first = isFirstPerson(settings);
  const example = first ? ex.first : ex.third;
  return `Falas NARRADAS (muito importante: a história é lida em áudio por UMA única voz, a da narradora): tudo é contado pela narradora${first ? ", em 1ª pessoa" : ""}, em ${lang.writing}. NÃO escreva linhas de diálogo: nada de travessão, raya, aspas nem parágrafos que começam numa fala. Quando alguém fala, conte a fala de forma curta e embutida na própria frase (ex.: ${example}); as falas são curtas e raras, só quando fazem diferença. Gemidos, suspiros e outros sons NUNCA viram onomatopeia escrita (proibido: ${ex.bad}): conte-os sempre ao narrar (ex.: ${ex.sounds}). Isto muda só a forma de contar: o nível de explicitude, os atos e todas as regras de segurança continuam iguais.`;
}

/**
 * Tipos de composição da capa. O tipo é sorteado de forma determinística por história (hash do tema + contexto), para a
 * variedade não depender da sorte do modelo; "casal abraçado" nunca é o padrão. Descrições em inglês (vão ao prompt de imagem).
 */
export const COVER_KINDS = [
  { id: "object", label: "symbolic object in the foreground", hint: "a single symbolic object from the story in the foreground (a key, a glass, a ring on a nightstand, a scarf, a ticket), the place softly out of focus behind it" },
  { id: "landmark", label: "iconic city landmark with mood", hint: "an iconic place of the story's city under the story's weather and light, small figures or none, atmosphere first" },
  { id: "detail", label: "scene detail", hint: "a close detail of the key moment: two hands almost touching, a half-open door, a lit window, a table set for two" },
  { id: "silhouette", label: "figure from behind or silhouette", hint: "one character seen from behind or as a silhouette, looking at the city, the sea or a window, the face not shown" },
  { id: "action", label: "scene of movement", hint: "a moment of movement in the story: running through rain, a dance, a car at night, a train platform, a staircase" },
  { id: "distance", label: "two figures at a distance", hint: "two characters far apart in a wide space, the tension between them carried by the space, light and composition (not touching)" },
  { id: "reflection", label: "reflection or framing", hint: "the characters seen through a reflection, a doorway, a window or a mirror, with an unusual frame" },
] as const;
export type CoverKindId = (typeof COVER_KINDS)[number]["id"];

function hashString(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Tipo de composição determinístico da história; nunca devolve `avoid` (ex.: o da série anterior) quando há alternativa. */
export function coverKindFor(seed: string, avoid?: string | null) {
  const pool = COVER_KINDS.filter((k) => k.id !== avoid);
  return pool[hashString(seed) % pool.length];
}

/** Instrução de conceito de capa que entra na bíblia. */
export function coverConceptRule(seed: string, style?: CoverStyle | CoverStyleChoice | null) {
  if (style === "sensual") {
    return "Tipo de composição da capa (decidido, siga-o): CAPA SENSUAL SUGESTIVA — o casal protagonista (todos adultos, 21+) em proximidade íntima no cenário da história, semi-nus de forma elegante e sugestiva (camisa branca aberta sobre o peito nu dele, ela de camisa desabotoada ou vestido caído no ombro, lençol, lingerie sutil, costas, ombros, pernas), olhares e toque, luz quente do lugar; descreva só roupa, pose, toque, olhar e luz, nunca nudez frontal, genitais, mamilos ou ato sexual.";
  }
  const kind = coverKindFor(seed);
  return `Tipo de composição da capa (sorteado, siga-o): ${kind.label} — ${kind.hint}.`;
}

/** O que a bíblia deve dizer em "cover_brief" conforme o estilo da capa (sensual × as demais). */
function coverBriefRule(seed: string, style: CoverStyle | CoverStyleChoice | null | undefined) {
  if (style === "sensual") {
    return `${coverConceptRule(seed, "sensual")} Descreva em 2 a 3 frases quem aparece (a aparência de cada um), a pose e o toque, o que cada um veste e o que está aberto ou caído, o lugar e a luz. Sem texto escrito na imagem; sem nudez frontal explícita, sem genitais nem mamilos visíveis, sem ato sexual.`;
  }
  return `${coverConceptRule(seed)} PROIBIDO como padrão: "casal abraçado", casal se beijando de frente ou pose genérica de capa de romance; só use o casal juntos se a história pedir e, mesmo assim, de ângulo e composição incomuns. Se a composição incluir personagens, descreva a aparência de quem aparece; objeto ou paisagem não precisam de pessoas. Sem texto escrito na imagem, sem nudez.`;
}

export function biblePrompt(
  theme: string,
  context: string,
  settings: GenerationSettings,
  tagSlugs: string[],
  existingCast: CastCharacter[] = [],
  /** Bloco de nomes já usados no catálogo (`namesInUseBlock`, lib/ai/names.ts); vazio na reescrita de texto (sem personagem nova). */
  namesBlock = "",
) {
  const maxCharacters = Math.max(4, existingCast.length);
  const lang = settingsLanguage(settings);
  const words = settings.parts * settings.wordsPerPart;
  const castBlock = existingCast.length
    ? `
Elenco existente — estas personagens JÁ têm histórias publicadas e voltam nesta:
${formatExistingCast(existingCast)}

Regras para o elenco existente:
- Mantenha nome, idade, origem, personalidade e aparência FIÉIS ao que está descrito acima, e coerentes com o que aconteceu nas histórias anteriores (não contradiga o passado; pode fazer referências leves a ele, sem spoiler desnecessário).
- TODAS elas devem aparecer em "characters", com "existing_slug" igual ao slug indicado e "visual" copiado da aparência acima.
${settings.regenerateText ? '- NÃO crie personagens novas: use SÓ as personagens do elenco acima (todas com "existing_slug" preenchido).' : `- Você pode criar personagens novas (com "existing_slug": null), desde que o total fique entre ${isMenage(settings) ? 3 : 2} e ${maxCharacters}.`}
`
    : "";
  const narratorName = settings.narratorId ? existingCast.find((c) => c.id === settings.narratorId)?.name : undefined;
  const pov = povBlock(settings, narratorName);
  const era = eraBlock(settings.era, settings.audienceMinAge);
  const chosenTags = (settings.tagSlugs ?? []).filter((s) => tagSlugs.includes(s));
  const tagsBlock = chosenTags.length
    ? `\nTags escolhidas pelo editor — a história deve refletir: ${chosenTags.join(", ")}. Elas são obrigatórias: devolva todas em "tags" (pode acrescentar outras da lista, nunca remover estas).\n`
    : "";
  // Aparência das personagens NOVAS: escolha do editor (tags) + regra padrão de variedade. Reescrita de texto não cria personagem.
  const appearance = settings.regenerateText ? "" : [ethnicityBlock(settings.castIds?.length ? [] : settings.ethnicities), appearanceVarietyBlock()].filter(Boolean).join("\n");
  const menage = isMenage(settings);
  const menageBlock = menage ? menageBibleBlock({ existingCount: existingCast.length, noNewCharacters: Boolean(settings.regenerateText) }) : "";
  const actsBlock = settings.acts?.length
    ? `\nAtos e posições da cena íntima (escolhidos pelo editor), em ordem — o roteiro da cena os percorre nessa ordem:\n${settings.acts
        .map((id, i) => `${i + 1}. ${getAct(id)?.label ?? id}`)
        .join("\n")}\n`
    : "";
  return [
    {
      role: "system" as const,
      content: `${EDITOR_ROLE}
Escreva em ${lang.writing}, com naturalidade e diversidade de personagens. Todos os textos do JSON voltados à leitora (title, subtitle, synopsis, cover_alt, outline) saem nesse idioma; os campos marcados "em INGLÊS" ficam em inglês.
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
Idioma da história: ${lang.writing}. Falas: ${lang.dialogueRule}.
Intensidade: ${settings.intensity} — ${intensityGuide(settings.intensity, lang)}
${settings.intensity === "intensa" ? intensaStructure(settings) : ""}${actsBlock}${tagsBlock}${menageBlock}${castBlock}${namesBlock ? `\n${namesBlock}\n` : ""}${appearance ? `\n${appearance}\n` : ""}
${cityRuleFor(lang)}${era ? `\n\n${era}` : ""}${pov ? `\n\n${pov}` : ""}\n\n${narratedSpeechBlock(settings)}

Devolva JSON com:
- "title": título curto e marcante (até 40 caracteres).
- "subtitle": chamada de uma frase (até 110 caracteres), como ${isAnonymousFormat(settings) ? `"Nunca contei isso a ninguém, mas aquela noite em Lisboa mudou tudo." (confessional, na 1ª pessoa de quem conta)` : `"Um encontro improvável em um bar de São Paulo e tudo o que vem depois."`} (exemplo em português: escreva a sua em ${lang.writing}).
- "synopsis": sinopse de 2 a 3 frases, sem spoilers do final.
- "tags": slugs escolhidos SOMENTE desta lista: ${tagSlugs.join(", ")}. Inclua ao menos uma representação, um estilo e exatamente uma intensidade${chosenTags.length ? ", mais todas as tags escolhidas pelo editor" : ""}.
- "setting": a cidade real e famosa (nomeada) e o lugar específico nela, mais a época${isPeriodEra(settings.era) ? " (a época indicada acima, com o lugar como era naquele tempo)" : ""}.
- "tone": tom e estilo da narração (pessoa do narrador, ritmo).
- "art_direction": em INGLÊS, a paleta-base das ILUSTRAÇÕES desta história (cada imagem ainda ajusta cor e luz ao seu momento), derivada do LUGAR e do CLIMA (não use uma paleta romântica padrão de vinho/ameixa/âmbar): 4 a 6 cores com nome de pigmento e onde aparecem, mais a luz típica do lugar. Ex.: Santos, armazém no porto → "sea-mist blues, oxidized rust, dull teal, sun-bleached cream, flat grey-white morning light off the water"; Lille no inverno → "rain greys, wet ochre, brick red, slate blue, pale diffuse daylight"; Detroit → "snow blue, tungsten yellow, steel grey, soot black, cold fluorescent and street light". Uma frase só.${
    settings.artDirection?.trim()
      ? ` O editor JÁ definiu a direção de arte (use-a, sem trocar as cores): ${settings.artDirection.trim()}`
      : ""
  }
- "characters": ${menage ? 3 : 2} a ${maxCharacters} personagens com "name", "age" (18 ou mais), "description" (personalidade, desejo, conflito nesta história), "visual" (traços FIXOS da aparência em INGLÊS, para ilustração consistente: idade aparente, tom de pele/etnia, cabelo (cor, textura, comprimento e penteado), olhos, formato do rosto, corpo, marcas; NÃO inclua roupa, calçado nem acessórios, porque o figurino muda a cada cena${isPeriodEra(settings.era) ? "; em época, penteado e traços coerentes com ela, sem nada moderno" : ""}) e "existing_slug" (slug do elenco existente, ou null se for personagem nova).
- "cover_brief": em INGLÊS, o CONCEITO da capa, específico DESTA história (objeto-símbolo, lugar icônico da cidade com clima e luz, detalhe de cena ou momento-chave), em 2 a 3 frases: o que está em primeiro plano, o lugar, a luz e o clima${isPeriodEra(settings.era) ? ", com vestuário e ambiente da época e sem nenhum objeto moderno" : ""}. ${coverBriefRule(`${theme}|${context}`, settings.coverStyle)}
- "cover_alt": descrição da capa em ${lang.writing} para leitores de tela (até 150 caracteres).
- "parts": lista com ${settings.parts} ${settings.parts === 1 ? "item" : "itens"} em ordem: "number" e "outline" (3 a 6 frases: o que acontece nesse trecho e o clima; ao citar os atos da cena íntima use termos neutros e curtos, como "sexo oral" ou "de quatro", sem vocabulário chulo). É UM texto contínuo dividido só para a escrita: as partes não são capítulos, não têm título nem gancho. A história começa na parte 1 e o arco se fecha, de forma satisfatória, na parte ${settings.parts}.${settings.intensity === "intensa" ? " Siga a estrutura obrigatória acima (abertura curta, cena de sexo longa no meio, desfecho curto)." : ""}`,
    },
  ];
}

export const bibleSchema = {
  name: "historia_biblia",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["title", "subtitle", "synopsis", "tags", "setting", "tone", "narrator", "signature", "art_direction", "characters", "cover_brief", "cover_alt", "parts"],
    properties: {
      title: { type: "string" },
      subtitle: { type: "string" },
      synopsis: { type: "string" },
      tags: { type: "array", items: { type: "string" } },
      setting: { type: "string" },
      tone: { type: "string" },
      narrator: { type: "string", description: "Nome exato de uma personagem de characters (1ª pessoa); vazio em 3ª pessoa." },
      signature: {
        type: "object",
        additionalProperties: false,
        required: ["name", "city"],
        properties: { name: { type: "string" }, city: { type: "string" } },
        description: "Assinatura do conto anônimo (nome fictício e cidade); vazios fora do anônimo.",
      },
      art_direction: { type: "string" },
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

/**
 * Bloco da cena íntima na escrita de uma parte: estilo da intensidade (vocabulário) e, havendo atos escolhidos, os
 * atos desta parte NA ORDEM (os das partes anteriores não se repetem e os das próximas não se antecipam).
 */
export function partActsBlock(settings: GenerationSettings, number: number, total: number): string {
  const style = sceneStyleFor(settings.intensity, settingsLanguage(settings));
  const acts = settings.acts ?? [];
  if (!acts.length) return `Se este trecho tiver cena íntima: ${style} ${ACTS_CONSENT}`;
  const { before, current, after } = actsForPart(acts, number, total, settings.intensity);
  const names = (ids: string[]) => ids.map((id) => getAct(id)?.label ?? id).join(", ");
  if (!current.length) {
    return `Este trecho não tem os atos da cena íntima${before.length ? ` (já aconteceram: ${names(before)})` : ""}${after.length ? ` (virão nas próximas partes: ${names(after)} — não antecipe)` : ""}. Se houver algum contato íntimo, siga o estilo: ${style} ${ACTS_CONSENT}`;
  }
  return `${style}

Cena íntima — atos e posições deste trecho, NESTA ORDEM (percorra todos, um de cada vez, sem pular nem trocar a ordem; entre um e outro, uma transição natural — um beijo, uma frase, um pedido para mudar de posição; dê a cada um o espaço proporcional ao tamanho do trecho). Adapte-os aos nomes, aos corpos e ao gênero das personagens da história ("ela"/"ele" abaixo indicam o papel); termine no clímax dos dois se esta for a última parte da cena:
${actsPromptList(current, settings.intensity)}${before.length ? `\nJá aconteceram nas partes anteriores (não repita): ${names(before)}.` : ""}${after.length ? `\nVirão nas próximas partes (não antecipe): ${names(after)}.` : ""}
${ACTS_CONSENT}`;
}

/** Escreve a parte `number` de `settings.parts` do texto único. */
export function partPrompt(bible: Bible, settings: GenerationSettings, number: number, previousSummaries: string[], previousEnding: string) {
  const part = bible.parts.find((p) => p.number === number);
  const lang = settingsLanguage(settings);
  const total = settings.parts;
  const single = total === 1;
  const last = number === total;
  // Intensa: a imagem de cena vem da abertura (sceneImagePart), sem intimidade física.
  const openingImage = settings.intensity === "intensa" && number === sceneImagePart(total, "intensa");
  const pov = povBlock(settings, bible.narrator, { part: { number, total } });
  const era = eraBlock(settings.era, settings.audienceMinAge);
  return [
    {
      role: "system" as const,
      content: `Você é ${lang.code === "pt-BR" ? "romancista brasileira" : "romancista"} e escreve histórias eróticas completas para adultos, que também são narradas em áudio.
${lang.code === "pt-BR" ? "Português do Brasil" : `Escreva em ${lang.writing}`}, prosa literária e envolvente, ${lang.dialogueRule}, parágrafos curtos para leitura no celular.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Bíblia da história:
${JSON.stringify({ title: bible.title, setting: bible.setting, tone: bible.tone, characters: bible.characters.map((c) => ({ name: c.name, age: c.age, description: c.description })), parts: bible.parts }, null, 1)}

Intensidade: ${settings.intensity} — ${intensityGuide(settings.intensity, lang)}
${partActsBlock(settings, number, total)}${isMenage(settings) ? `\n${menagePartBlock()}` : ""}
${cityRuleFor(lang)}${era ? `\n${era}` : ""}${pov ? `\n${pov}` : ""}\n${narratedSpeechBlock(settings)}
${previousSummaries.length ? `O que já aconteceu nas partes anteriores:\n${previousSummaries.map((s, i) => `${i + 1}. ${s}`).join("\n")}` : isAnonymousFormat(settings) ? "Esta é a abertura: quem conta se apresenta (abertura confessional) e já situa o cenário e as personagens." : "Esta é a abertura: apresente os personagens e o cenário."}
${previousEnding ? `Final do trecho anterior (continue EXATAMENTE daqui, sem repetir nem resumir):\n"""${previousEnding}"""` : ""}

${single ? "Escreva a história inteira." : `Escreva a parte ${number} de ${total} de um texto ÚNICO e contínuo.`}
Roteiro${single ? "" : " desta parte"}: ${part?.outline ?? ""}${
        settings.intensity === "intensa"
          ? `\nEstrutura${single ? "" : " deste trecho"} (intensidade intensa: abertura curta, cena de sexo longa no meio, desfecho curto): ${intensaPartLabel(number, total, total * settings.wordsPerPart)}. Respeite essa proporção: a cena de sexo é a maior parte, com progressão e mais de um momento.`
          : ""
      }
${settings.regenerateText?.instruction ? `Instrução extra do editor (vale sob as regras de segurança): ${settings.regenerateText.instruction}\n` : ""}${last ? "Feche o arco da história de forma satisfatória." : "NÃO termine com gancho nem com fechamento: o texto continua direto na próxima parte, sem título, sem resumo e sem \"continua\"."}

Devolva JSON com:
- "body": ${single ? "a história" : "o trecho"} com ${settings.wordsPerPart - 150} a ${settings.wordsPerPart + 150} palavras. Parágrafos separados por linha em branco. Use "---" sozinho numa linha para troca de cena e *itálico* para pensamentos. Sem título${single ? "" : " e sem numerar a parte"}.
- "summary": resumo do que aconteceu ${single ? "" : "neste trecho "}em 2 frases.
- "image_prompt": em INGLÊS, ${
        openingImage
          ? `um momento da ABERTURA ${single ? "da história" : "deste trecho"} (antes da cena de sexo), ainda sem intimidade física: o encontro, o olhar, o lugar, a tensão`
          : `uma cena marcante e sugestiva ${single ? "da história" : "deste trecho"}`
      } para ilustração horizontal: o que a imagem mostra NESSA passagem do texto — quem está lá, o que fazem, onde, a luz. Descreva só o visual, em termos sugestivos: o texto pode ser explícito, a ilustração não, então NÃO copie atos sexuais nem vocabulário explícito para cá. Sem nudez explícita e sem texto.
- "image_cast": lista com os nomes (exatamente como na bíblia) SÓ das personagens que aparecem na ilustração: quem não está na passagem não entra.
- "image_outfit": em INGLÊS, a roupa e os acessórios de CADA personagem de "image_cast" NAQUELA passagem, conforme o texto (ex.: ao sair da balada, "Helena in a fitted black cocktail dress and heels; Rafael in a dark shirt and jacket"${isPeriodEra(settings.era) ? "; em época, figurino da época, nunca roupa moderna" : ""}). Se o texto não diz a roupa, escolha um figurino coerente com o lugar, a hora e a ocasião da passagem — nunca "roupa casual genérica" (camiseta, bermuda, descalço) fora de contexto. Só os traços FIXOS (cabelo, cor, idade, corpo) vêm da bíblia.
- "image_place": em INGLÊS, o lugar exato, a hora do dia e a luz DESSE momento, conforme o texto (ex.: "wet street outside a Manhattan nightclub at 2 a.m., neon signs and streetlights"), não o cenário geral da história${isPeriodEra(settings.era) ? " (em época: iluminação de velas, lampiões ou lareira, sem objetos modernos)" : ""}.
- "image_props": em INGLÊS, 3 a 5 objetos CONCRETOS e específicos do lugar e do momento, tirados do texto desta passagem (ex.: "a spiral notebook on the crate, chipped enamel mugs, steam rising from the pipes"). Nada genérico (nada de "furniture", "decor"); só objetos citados ou naturais naquele lugar. Sem nenhum objeto sexual.
- "image_mood_light": em INGLÊS, até 120 caracteres: a hora do dia, a luz e a cor dominante DESSE momento, para ajustar a paleta da história à cena (ex.: "rainy night, cold blues with a single amber lamp glow"; "late afternoon, golden low sun, warm ochres"; "grey overcast morning, cool neutral greys"). Só cor e luz; nada de pessoas, atos ou texto.
- "ambient_prompt": em INGLÊS, o som ambiente do lugar principal, sem vozes nem música com letra (ex.: "quiet late-night bar ambience, soft jazz piano far away, glasses clinking, rain on window").`,
    },
  ];
}

export const partSchema = {
  name: "historia_parte",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["body", "summary", "image_prompt", "image_cast", "image_outfit", "image_place", "image_props", "image_mood_light", "ambient_prompt"],
    properties: {
      body: { type: "string" },
      summary: { type: "string" },
      image_prompt: { type: "string" },
      image_cast: { type: "array", items: { type: "string" } },
      image_outfit: { type: "string" },
      image_place: { type: "string" },
      image_props: { type: "string" },
      image_mood_light: { type: "string" },
      ambient_prompt: { type: "string" },
    },
  },
};

/** Figurino e lugar da passagem ilustrada (vêm do texto, via IA): ver lib/ai/scene-look.ts. */
export type SceneLookInput = {
  /** Personagens que aparecem (nomes da bíblia); vazio = todas, como antes. */
  present?: string[];
  /** Roupa de cada personagem presente, em inglês, conforme a passagem. */
  outfit?: string;
  /** Lugar exato, hora e luz do momento, em inglês. */
  place?: string;
  /** Objetos concretos da passagem (caderno, faiança, vapor nos canos…), em inglês. */
  props?: string;
  /** Cor e luz dominante deste momento (`mood_light`, inglês curto): ajusta a paleta-base da história nesta imagem. */
  mood?: string;
  /** Enquadramento/câmera desta imagem (compositionFor, lib/ai/art-direction.ts); vazio = sem direção de câmera. */
  shot?: string;
  /**
   * Pedido extra do admin ao refazer a imagem ("Refazer imagem"; já validado por checkEditInstruction). Entra sanitizado
   * (nenhum termo explícito) no fim do prompt e nunca vale mais que as regras de segurança.
   */
  request?: string;
};

/**
 * Direção de arte das ilustrações de cena (mesma linguagem das capas). Padrão horizontal; `square` é a imagem do
 * modo ouvir (1:1). `look` leva o que vem da PASSAGEM do texto: quem aparece, a roupa e o lugar/hora/luz. Só entram
 * na imagem as personagens presentes, com os traços fixos (`visual`); a roupa da passagem vale mais que qualquer
 * roupa citada no `visual`. A cena e os campos do `look` passam por sanitizeIntimateScene (nenhum vocabulário
 * explícito do texto vai para a imagem).
 */
export function sceneImagePrompt(
  scene: string,
  bible: { characters: { name: string; visual: string }[]; setting: string; art_direction?: string | null; era?: string | null },
  format: "wide" | "square" = "wide",
  look: SceneLookInput = {},
) {
  const wanted = new Set((look.present ?? []).map((n) => foldKey(n)));
  const shown = wanted.size ? bible.characters.filter((c) => wanted.has(foldKey(c.name))) : bible.characters;
  const people = shown.length ? shown : bible.characters;
  const outfit = sanitizeIntimateScene(look.outfit ?? "");
  const place = sanitizeIntimateScene(look.place ?? "");
  const props = sanitizeIntimateScene(look.props ?? "");
  const storySetting = sanitizeIntimateField(bible.setting ?? "");
  const request = sanitizeIntimateScene((look.request ?? "").replace(/\s+/g, " ").trim()).slice(0, 500);
  return [
    format === "square"
      ? "Square editorial illustration for a romance story, 1:1 frame, the subject stays clear."
      : "Horizontal editorial illustration for a romance story, wide frame.",
    GOUACHE_STYLE,
    "Characters with emotion and personality, intimate and narrative mood.",
    DESIRE_GAZE,
    SCENE_LIGHT,
    paletteSentence(bible.art_direction, look.mood),
    NATURAL_IMPERFECTION,
    compositionSentence(look.shot),
    "All characters are clearly adults. Tasteful and sensual, no explicit nudity. No text, no letters, no watermark.",
    `Characters${wanted.size ? " (ONLY these people appear in the image; nobody else)" : ""} — keep their fixed traits (age, skin, hair, eyes, build): ${people.map((c) => `${c.name}: ${sanitizeIntimateField(c.visual ?? "")}`).join("; ")}.`,
    outfit ? `Outfits in this scene (from the story passage; they override any clothing mentioned in the descriptions above): ${outfit}.` : "",
    storySetting ? `Setting of the story: ${storySetting}.` : "",
    eraImageClause(bible.era),
    place ? `Place, time and light of this exact moment (from the story passage): ${place}.` : "",
    props ? `Concrete objects in the scene, painted with specific detail (from the story passage): ${props}.` : "",
    "Clothing, place and time of day follow the scene exactly; dress the characters as the place and occasion call for, never in generic casual clothes unless the scene says so.",
    `Scene: ${sanitizeIntimateScene(scene)}`,
    request ? `Extra request from the editor for this image (apply it on top of the scene; the rules above always win): ${request}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

const foldKey = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/**
 * Análise da cena íntima (todas as intensidades), feita depois do texto pronto: onde começa e termina a cena
 * de sexo (índices dos parágrafos numerados), quem participa, os momentos da cena que viram imagem íntima
 * (`imageCount`: 1 na leve; na média/intensa com atos, 1 POR ATO, na ordem dos atos, no parágrafo em que cada ato
 * acontece; sem atos, 1 na média e 2 na intensa — cada um com a descrição visual e o parágrafo depois do qual a
 * imagem entra) e os pontos de som de prazer na narração (respiração, suspiro e gemido suave; gemido pleno só na
 * intensa).
 * Não reescreve o texto.
 */
export function intimateScenePrompt(input: {
  paragraphs: string[];
  characters: { name: string; age: number; visual: string }[];
  setting: string;
  intensity: Intensity;
  /** Obsoleto (narradora única, dez/2026): a análise não pede mais efeitos de áudio. Aceito e ignorado. */
  maxEffects?: number;
  /** Quantas imagens íntimas (momentos) pedir: 1 (leve), 1 por ato (média/intensa com atos) ou 1/2 (sem atos). */
  imageCount?: number;
  /** Atos escolhidos para a cena (lib/ai/acts.ts): cada imagem informa qual deles mostra. */
  acts?: string[];
  /** Texto em 1ª pessoa: nome da narradora (o "eu" do texto). Ausente em 3ª pessoa. */
  narrator?: string;
  /** Ménage (tag `menage`): a cena tem TRÊS participantes e as posições são as a três (trio_*). */
  menage?: boolean;
}) {
  // Cada imagem tem UMA posição do catálogo (lib/ai/poses.ts), escolhida pelo contexto do casal e diferente das outras.
  const acts = (input.acts ?? []).filter((id) => getAct(id));
  // Média/intensa com atos: uma imagem por ato (até MAX_ACTS). Sem atos: 1 ou 2 (histórias antigas).
  const perAct = input.intensity !== "leve" && acts.length > 0 && (input.imageCount ?? 0) >= Math.min(MAX_ACTS, acts.length);
  const images = perAct ? Math.min(MAX_ACTS, acts.length) : Math.max(1, Math.min(2, Math.round(input.imageCount ?? 1)));
  const actRule = acts.length
    ? `"act": o id do ato (da lista de atos abaixo) que o texto mostra naquele momento; o texto manda: escolha o ato que realmente acontece ali. Atos da história, em ordem:
${actsIdList(acts)}
Poses recomendadas por ato (use uma delas em "pose" quando servir ao momento): ${acts.map((id) => `${id} → ${posesForAct(id).join(", ")}`).join("; ")}.`
    : `"act": sempre "" (não há atos definidos).`;
  const poseRule = `"pose": o id de UMA posição da lista abaixo, a que melhor combina com o que acontece naquele momento do texto, com as personagens (idade, corpo, aparência) e com o lugar (cama, sofá, banho, janela…). ${images === 2 ? "As 2 imagens usam posições DIFERENTES. " : ""}Use só ids desta lista. A posição escolhida é adicionada à imagem automaticamente: o "image_prompt" descreve gestos, expressão, lugar e luz coerentes com ela, sem descrever outra posição.
Posições:
${poseCatalogText(input.menage ? 3 : undefined)}`;
  const poseRuleMany = poseRule.replace("Use só ids desta lista.", "Cada imagem usa uma posição DIFERENTE das outras. Use só ids desta lista.");
  // O texto da história é explícito; a imagem não: nada do vocabulário nem do ato entra no "image_prompt".
  const noExplicit = `O texto da história é explícito, mas a ILUSTRAÇÃO não: o "image_prompt" NÃO descreve o ato sexual nem repete o vocabulário do texto — só gestos de carinho, expressão, olhar, lugar, luz e quem está em quadro. O lugar e a luz seguem os parágrafos daquele momento (não o cenário geral).`;
  const moodRule = `Cada momento também leva "mood_light": em INGLÊS, até 120 caracteres, a hora do dia, a luz e a cor dominante daquele momento, em tons quentes e luz baixa (ex.: "late night, low amber lamp glow, warm rose shadows"; "rainy dusk, warm lamplight against cool blue windows"). Só cor e luz; nada de pessoas, atos ou texto.`;
  const nudity = `${noExplicit} ${moodRule} Pode ter nudez total (corpos nus por inteiro, inclusive o sexo visível de forma natural, como num desenho erótico artístico) e poses eróticas do casal (carícias, beijos pelo corpo, corpos entrelaçados, preliminares), mas SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos. Todos claramente adultos, afetuosos e consentindo. Use a aparência das personagens: ${input.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}. Lugar: ${input.setting}.`;
  const momentsTask = perAct
    ? `4. "moments": EXATAMENTE ${images} momentos, UM POR ATO, na ordem dos atos (o 1º momento mostra o 1º ato da lista, o 2º o 2º, e assim por diante): cada imagem é uma ilustração artística e sensual DAQUELE ato. Cada um com "paragraph" (número do parágrafo DENTRO da cena em que aquele ato acontece no texto; a imagem entra logo depois dele; os parágrafos crescem junto com os atos), "act" (o id do ato daquele momento, exatamente como na lista), "image_prompt" (em INGLÊS, a descrição visual daquele momento: gestos, expressões, lugar, luz — sem descrever o ato), ${actRule} e ${poseRuleMany} A pose de cada imagem é uma das recomendadas para o ato dela. ${nudity}`
    : images === 2
      ? `4. "moments": EXATAMENTE 2 momentos DIFERENTES da cena para ilustrações artísticas e sensuais, em ordem: o 1º no primeiro terço da cena e o 2º no segundo terço, com progressão diferente e poses diferentes (ex.: preliminares e depois os corpos entrelaçados em outra posição). Cada um com "paragraph" (número do parágrafo DENTRO da cena depois do qual a imagem entra; o 2º pelo menos 2 parágrafos depois do 1º) e "image_prompt" (em INGLÊS, a descrição visual daquele momento: gestos, expressões, lugar, luz), ${actRule} e ${poseRule} ${nudity}`
      : `4. "moments": lista com 1 momento da cena para uma ilustração artística e sensual, com "paragraph" (número do parágrafo em que esse momento acontece, dentro da cena), "image_prompt" (em INGLÊS, a descrição visual: gestos, expressões, lugar, luz), ${actRule} e ${poseRule} ${nudity}`;
  return [
    {
      role: "system" as const,
      content: `Você é editora de uma plataforma brasileira de ficção romântica e erótica para adultos. Você analisa um texto pronto, sem reescrevê-lo.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens: ${input.characters.map((c) => `${c.name} (${c.age} anos)`).join(", ")}.${narratorNote(input.narrator)}

Texto da história, em parágrafos numerados:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Tarefas:
1. Ache a PRINCIPAL cena de sexo (ou de intimidade física mais intensa) entre personagens adultas e consentidas. Se não houver nenhuma, devolva "has_scene": false e o resto vazio/zero.
2. "start_paragraph": número do parágrafo em que a cena começa de fato (o primeiro toque íntimo, não a conversa antes). "end_paragraph": onde ela termina.
3. "participants": nomes (exatamente como na lista de personagens) de quem está na cena${input.menage ? " (ménage: os TRÊS adultos da cena; todos em quadro nas imagens, nenhum de fora)" : ""}.
${momentsTask}`,
    },
  ];
}

export const intimateSceneSchema = {
  name: "historia_cena_intima",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["has_scene", "start_paragraph", "end_paragraph", "participants", "moments"],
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
          required: ["paragraph", "image_prompt", "act", "pose", "mood_light"],
          properties: {
            paragraph: { type: "integer" },
            image_prompt: { type: "string" },
            /** Cor e luz do momento (inglês curto, sanitizado no servidor). */
            mood_light: { type: "string" },
            /** Id do ato (lib/ai/acts.ts) que o momento mostra; "" sem atos. Validado no servidor. */
            act: { type: "string" },
            pose: { type: "string", enum: INTIMATE_POSES.map((p) => p.id) },
          },
        },
      },
    },
  },
};

/**
 * Análise do som ambiente por trecho (todas as intensidades), feita depois do texto pronto: divide a história em
 * poucos trechos por mudança de LUGAR/atmosfera e descreve, em inglês, o som de fundo de cada um (uma faixa em loop
 * por trecho). Só diz onde cada trecho COMEÇA; o servidor liga os trechos, funde os pequenos e corta no máximo
 * (normalizeAmbientPlan em lib/ai/ambient.ts). Não reescreve o texto. O prompt de som nunca leva texto sexual nem
 * explícito: na cena íntima, um quarto calmo.
 */
export function ambientPlanPrompt(input: { paragraphs: string[]; setting: string; maxSegments: number }) {
  return [
    {
      role: "system" as const,
      content: `Você é a editora de som de uma plataforma brasileira de ficção romântica e erótica para adultos. Você analisa um texto pronto, sem reescrevê-lo, e planeja o som de fundo (ambiente) da leitura e da narração.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Cenário geral da história: ${input.setting || "(não informado)"}.

Texto da história, em parágrafos numerados:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Tarefa: Divida o texto em trechos de som ambiente. Cada trecho vira uma faixa de som em loop, que troca quando a história muda de lugar.
1. No máximo ${input.maxSegments} trechos, em ordem, cobrindo o texto todo. Responda só com "start_paragraph" (o número do parágrafo em que o trecho COMEÇA; o primeiro é sempre 0; os seguintes crescem). Cada trecho vai até o começo do próximo.
2. Um trecho novo só quando as personagens MUDAM de lugar ou a atmosfera muda de verdade (de dentro para fora, de um bar para a rua, da rua para um quarto, tempestade que começa, amanhecer). A mesma cena num lugar só é UM trecho. Nunca crie dois trechos vizinhos do mesmo lugar e não crie trecho minúsculo (menos de 10% do texto): junte-o ao vizinho. Uma história toda no mesmo lugar tem 1 trecho.
3. "label": nome curto do lugar, em português do Brasil, até 3 palavras (ex.: "Bar", "Rua à noite", "Quarto", "Praia ao entardecer").
4. "prompt": a descrição do SOM de fundo daquele trecho, em INGLÊS, até 300 caracteres. É o som do lugar onde as personagens ESTÃO naquele trecho (dentro ou fora, clima, hora do dia): se elas saíram do bar, o trecho seguinte NÃO tem som de bar. Descreva uma cama sonora contínua e estável (chuva constante, ondas, vento nas árvores, murmúrio distante e abafado, ar-condicionado, motor ao longe, grilos, fogo na lareira, tráfego distante), SEM sons isolados que se repetem de forma notória quando a faixa dá a volta no loop (copo tilintando, porta batendo, passos, buzina, cachorro latindo, relógio). Sem vozes nem pessoas falando, sem gemidos nem respiração, sem música com letra. NUNCA descreva sexo, corpos, nudez ou qualquer coisa explícita: na cena íntima, o som é o do lugar (um quarto calmo, a casa em silêncio, a chuva lá fora), baixo e tranquilo.`,
    },
  ];
}

export const ambientPlanSchema = {
  name: "historia_ambiente_trechos",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["segments"],
    properties: {
      segments: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["start_paragraph", "label", "prompt"],
          properties: {
            start_paragraph: { type: "integer" },
            label: { type: "string" },
            prompt: { type: "string" },
          },
        },
      },
    },
  },
};

/** Nota das análises que leem o texto pronto quando ele é narrado em 1ª pessoa: o "eu" é a narradora. Vazia em 3ª pessoa. */
export function narratorNote(narrator?: string | null): string {
  const name = narrator?.trim();
  return name ? `\nO texto é narrado em 1ª pessoa: o "eu" (eu, me, meu, minha; I, yo, je) é ${name}. Ela é personagem da cena como as outras: ao citar quem participa, aparece, fala ou faz um som, use "${name}", mesmo quando o nome dela não está no parágrafo.` : "";
}

/** Resolve, em lote e barato, quem diz as falas que as heurísticas não conseguiram atribuir. */
export function speakerPrompt(items: { id: number; before: string; line: string; after: string }[], names: string[], narrator?: string) {
  return [
    {
      role: "system" as const,
      content: `Você revisa um trecho de ficção adulta (em qualquer idioma) para identificar quem diz cada fala. Não reescreva nada.
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens possíveis: ${names.join(", ")}.${narratorNote(narrator)}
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
  /** Posições (lib/ai/poses.ts) já usadas nas imagens íntimas da história: as novas escolhem outras. */
  usedPoses?: string[];
  /** Atos da cena (lib/ai/acts.ts), quando a história foi gerada com eles: as poses das íntimas combinam com os atos. */
  acts?: string[];
  /**
   * Cena íntima que já tem uma imagem POR ATO (média/intensa geradas com atos): as imagens novas ficam fora dela e são
   * todas de cena (não repetem os atos). Com isto, passe `scene: null`.
   */
  sceneCovered?: { start: number; end: number } | null;
  /** Texto em 1ª pessoa: nome da narradora (o "eu" do texto). Ausente em 3ª pessoa. */
  narrator?: string;
  /** Ménage (tag `menage`): as imagens íntimas mostram os TRÊS adultos e usam as posições a três (trio_*). */
  menage?: boolean;
}) {
  const covered = input.sceneCovered
    ? ` A cena íntima (parágrafos ${input.sceneCovered.start} a ${input.sceneCovered.end}) já tem uma ilustração para cada ato: não escolha momentos dentro dela.`
    : "";
  const intimateAllowed = input.intensity !== "leve" && Boolean(input.scene);
  const sceneRule = intimateAllowed
    ? `A cena íntima principal vai dos parágrafos ${Math.max(input.scene!.start, input.sampleParagraphs)} a ${input.scene!.end}. Para os parágrafos-alvo DENTRO desse intervalo use "kind": "intimate" (ilustração artística e sensual do casal: pode ter nudez total e poses eróticas — carícias, beijos pelo corpo, corpos entrelaçados, preliminares —, mas SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos; todos claramente adultos, afetuosos e consentindo; descreva ${input.menage ? "os três adultos inteiros em quadro, todos presentes e consentindo" : "o casal inteiro em quadro"}). Nos demais use "kind": "scene".`
    : `Use sempre "kind": "scene".${covered}`;
  const used = (input.usedPoses ?? []).filter(Boolean);
  const acts = (input.acts ?? []).filter((id) => getAct(id));
  const actsHint = acts.length
    ? ` A cena da história percorre estes atos, em ordem: ${acts.map((id) => `${id} (${posesForAct(id).join(", ")})`).join("; ")}; para cada imagem íntima prefira uma pose do ato que o texto mostra naquele ponto (as poses entre parênteses).`
    : "";
  const poseRule = intimateAllowed
    ? `para "kind": "intimate", o id de UMA posição da lista abaixo, a que melhor combina com aquele momento do texto, com as personagens e com o lugar; cada imagem íntima usa uma posição DIFERENTE das outras${used.length ? ` e diferente das já usadas na história (${used.join(", ")})` : ""}.${actsHint} A posição é adicionada à imagem automaticamente: o "prompt" descreve gestos, expressão, lugar e luz coerentes com ela, sem descrever outra posição. Para "kind": "scene", devolva "". Use só ids desta lista.
Posições:
${poseCatalogText(input.menage ? 3 : undefined)}`
    : `sempre "" (não há imagem íntima).`;
  return [
    {
      role: "system" as const,
      content: `Você é diretora de arte de uma plataforma brasileira de ficção romântica e erótica para adultos. Você lê um texto pronto, sem reescrevê-lo, e escolhe os momentos que viram ilustrações enquanto a história é ouvida.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Personagens: ${input.characters.map((c) => `${c.name} (${c.age} anos)`).join(", ")}.${narratorNote(input.narrator)}
Traços fixos de aparência (cabelo, cor, idade, corpo; use para manter a consistência entre as imagens — a roupa e o lugar vêm do texto de cada passagem, não daqui): ${input.characters.map((c) => `${c.name}: ${c.visual}`).join("; ")}. Lugar: ${input.setting}.

Texto da história, em parágrafos numerados:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Tarefa: devolva EXATAMENTE ${input.targets.length} momentos em "moments", na ordem do texto, um para cada parágrafo-alvo: ${input.targets.join(", ")}. O servidor reservou esses parágrafos para as imagens ficarem espalhadas pela história; escolha o momento mais visual até 2 parágrafos de distância de cada alvo (o "paragraph" que você devolve é o parágrafo que a imagem ilustra). ${input.existing.length ? `Já existem imagens nos parágrafos ${input.existing.join(", ")}: não repita esses momentos. ` : ""}Cada momento é diferente dos outros (lugar, gesto, luz, enquadramento).
Cada momento tem:
- "paragraph": número do parágrafo;
- "kind": "scene" ou "intimate". ${sceneRule}
- "prompt": descrição visual em INGLÊS, objetiva, de uma imagem QUADRADA: o que fazem, expressão, lugar, luz. O texto pode ser explícito, a ilustração não: NÃO copie atos sexuais nem vocabulário explícito para o "prompt". Sem texto na imagem. Personagens sempre claramente adultas.
- "characters": nomes (exatamente como na lista de personagens) SÓ de quem aparece nessa passagem: quem não está lá não entra na imagem.
- "outfit": em INGLÊS, a roupa de cada personagem de "characters" NAQUELA passagem, conforme o texto (ex.: saindo da balada → vestido/roupa de balada; em casa à noite → roupa de dormir). Se o texto não diz, escolha um figurino coerente com o lugar, a hora e a ocasião — nunca "roupa casual genérica" fora de contexto. Para "kind": "intimate", "".
- "place": em INGLÊS, o lugar exato, a hora do dia e a luz DAQUELA passagem (ex.: "rainy street outside a nightclub at 2 a.m., neon reflections"), não o cenário geral.
- "props": em INGLÊS, 3 a 5 objetos CONCRETOS e específicos daquele lugar e momento, tirados do texto (ex.: "a spiral notebook, chipped enamel mugs, steam rising from the pipes"); nada genérico, nenhum objeto sexual. Para "kind": "intimate", "".
- "mood_light": em INGLÊS, até 120 caracteres: a hora do dia, a luz e a cor dominante DAQUELA passagem, para ajustar a paleta da história à cena (ex.: "rainy night, cold blues with a single amber lamp glow"; "late afternoon, golden low sun, warm ochres"; "grey overcast morning, cool neutral greys"). Para "kind": "intimate": tons quentes e luz baixa. Só cor e luz; nada de pessoas, atos ou texto.
- "pose": ${poseRule}`,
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
          required: ["paragraph", "kind", "prompt", "characters", "outfit", "place", "props", "mood_light", "pose"],
          properties: {
            paragraph: { type: "integer" },
            kind: { type: "string", enum: ["scene", "intimate"] },
            prompt: { type: "string" },
            characters: { type: "array", items: { type: "string" } },
            outfit: { type: "string" },
            place: { type: "string" },
            props: { type: "string" },
            mood_light: { type: "string" },
            pose: { type: "string", enum: ["", ...INTIMATE_POSES.map((p) => p.id)] },
          },
        },
      },
    },
  },
};

// --- Tradução (idiomas) ------------------------------------------------------------------------------------

/**
 * Traduz um trecho do texto da história (parágrafos numerados) para outro idioma, mantendo EXATAMENTE os mesmos
 * parágrafos (o servidor remonta o texto sobre a estrutura do original: lib/story-text.ts rebuildTranslatedBody). A
 * tradução é fiel ao NÍVEL DE EXPLICITUDE do original (não suaviza nem censura) com o vocabulário natural do idioma de
 * destino na intensidade da história; as SAFETY_RULES continuam valendo. `retry`: a tentativa anterior errou a contagem.
 */
export function translateParagraphsPrompt(input: {
  paragraphs: string[];
  from: LanguageProfile;
  to: LanguageProfile;
  intensity: Intensity;
  /** Nomes das personagens (não se traduzem). */
  names: string[];
  /** Posição do trecho no texto: [atual, total] (1-based). */
  chunk: [number, number];
  /** Final do trecho anterior já traduzido, para manter tom e terminologia. */
  previousTail?: string;
  /** Contagem esperada diferente da devolvida na tentativa anterior. */
  retry?: { expected: number; got: number };
  /** Texto narrado em 1ª pessoa: a tradução mantém a 1ª pessoa (e, no conto anônimo, o tom confessional). */
  firstPerson?: boolean;
}) {
  const n = input.paragraphs.length;
  const retry = input.retry
    ? `\nATENÇÃO: na tentativa anterior você devolveu ${input.retry.got} itens em vez de ${input.retry.expected}. Desta vez, exatamente ${input.retry.expected}, um para cada parágrafo numerado, sem juntar nem dividir nenhum.\n`
    : "";
  return [
    {
      role: "system" as const,
      content: `Você é tradutora literária de ficção erótica para adultos, de ${input.from.writing} para ${input.to.writing}. Traduz com fidelidade total ao sentido, ao tom, ao ritmo e ao NÍVEL DE EXPLICITUDE do original: não suaviza, não censura, não resume, não acrescenta nem corta nada.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Traduza os parágrafos numerados abaixo, de ${input.from.writing} para ${input.to.writing}. Este é o trecho ${input.chunk[0]} de ${input.chunk[1]} do mesmo texto.

Regras de alinhamento (obrigatórias):
- Devolva EXATAMENTE ${n} ${n === 1 ? "item" : "itens"} em "paragraphs", na mesma ordem: o item i é a tradução do parágrafo [i]. Nunca junte dois parágrafos, nunca divida um em dois, nunca omita nem acrescente parágrafo.
- Preserve o markdown: *itálico* e **negrito** nos mesmos trechos. Não escreva "#", "---" nem "{{asset:...}}".
- Só o texto traduzido de cada parágrafo: sem número, sem aspas em volta, sem comentários, sem quebra de linha dentro do item.${retry}
Regras de tradução:
- Nomes de personagens não se traduzem${input.names.length ? ` (${input.names.join(", ")})` : ""}. Cidades e lugares famosos usam o nome usual em ${input.to.writing}.
- Falas: ${input.to.dialogueRule}. Se o original já traz as falas narradas dentro da frase (o padrão atual), mantenha-as narradas, curtas e embutidas na frase no idioma de destino, sem criar linhas de diálogo, travessão, aspas de fala nem onomatopeia ("Ahh", "Hmm"): sons e gemidos continuam narrados. Só se o original ainda tiver linhas de diálogo (textos antigos), converta a pontuação das falas para a convenção do idioma (${input.to.legacyDialogueRule}); a fala continua a mesma e a marcação do narrador também.
- Expressões idiomáticas, gírias e trocadilhos: adapte ao sentido equivalente em ${input.to.writing}, nunca palavra por palavra.
- Nas cenas íntimas, mantenha o mesmo nível de explicitude do original, com o vocabulário natural do idioma de destino (não acrescente nem retire atos). Referência do registro da intensidade desta história: ${sceneStyleFor(input.intensity, input.to)}
- Idades e consentimento das personagens ficam exatamente como no original.${input.firstPerson ? `\n- O texto é narrado em 1ª pessoa por uma personagem: mantenha a 1ª pessoa (${input.to.firstPerson.pronoun}) e a voz dela em todo o trecho; nunca passe para a 3ª pessoa. O tom (por exemplo, confessional e coloquial) continua o mesmo.` : ""}
${input.previousTail ? `\nFinal do trecho anterior, já traduzido (só contexto; não traduza de novo):\n"""${input.previousTail}"""\n` : ""}
Parágrafos:
${input.paragraphs.map((p, i) => `[${i}] ${p}`).join("\n")}

Devolva JSON: {"paragraphs": ["<tradução do [0]>", "<tradução do [1]>", ...]}`,
    },
  ];
}

export const translateParagraphsSchema = {
  name: "historia_traducao",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["paragraphs"],
    properties: { paragraphs: { type: "array", items: { type: "string" } } },
  },
};

/**
 * Traduz campos curtos (título, chamada, sinopse, alt da capa; nome e descrição de categoria, série, personagem, tag) de
 * uma vez. Devolve JSON com as MESMAS chaves de `fields`.
 */
export function translateFieldsPrompt(input: { fields: Record<string, string>; from: LanguageProfile; to: LanguageProfile; context: string; firstPerson?: boolean }) {
  const keys = Object.keys(input.fields);
  return [
    {
      role: "system" as const,
      content: `Você é tradutora e editora de uma plataforma de ficção romântica e erótica para adultos. Traduz textos curtos de vitrine de ${input.from.writing} para ${input.to.writing}, com fidelidade ao sentido e ao tom, soando natural e atraente.
${SAFETY_RULES}
Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `${input.context}

Traduza cada campo abaixo, de ${input.from.writing} para ${input.to.writing}. Devolva JSON com EXATAMENTE as mesmas chaves (${keys.map((k) => `"${k}"`).join(", ")}), cada uma com a tradução do campo. Mantenha tamanho parecido com o original; nomes próprios de pessoas não se traduzem; campo vazio continua vazio. Sem markdown, sem aspas extras.${input.firstPerson ? ` Título, chamada e sinopse desta história estão na 1ª pessoa (a voz de quem conta): mantenha a 1ª pessoa. A assinatura do conto: "signature_name" é um nome próprio e NÃO se traduz; "signature_city" usa o nome usual da cidade em ${input.to.writing}.` : ""}

${keys.map((k) => `${k}: ${JSON.stringify(input.fields[k])}`).join("\n")}`,
    },
  ];
}

/** Esquema do JSON de translateFieldsPrompt: um texto por chave. */
export function translateFieldsSchema(keys: string[]) {
  return {
    name: "traducao_campos",
    schema: {
      type: "object",
      additionalProperties: false,
      required: keys,
      properties: Object.fromEntries(keys.map((k) => [k, { type: "string" }])),
    },
  };
}
