// Prazer Guiado: prompts das falas da narradora (texto) e limpeza do que a IA devolve. Puro e testável
// (tests/guided-prompts.test.ts). As regras de segurança são as MESMAS dos contos (SAFETY_RULES e ACTS_CONSENT de
// lib/ai/prompts.ts), repetidas aqui sem mudança; as regras próprias do guiado só somam restrições.

import { ACTS_CONSENT, SAFETY_RULES } from "@/lib/ai/prompts";
import { GUIDED_LINE_COUNTS, GUIDED_POOL_KINDS, GUIDED_TOYS, toyLabel, type GuidedLevel, type GuidedLineKind, type GuidedPhase, type GuidedPoolKind } from "@/lib/guided/options";
import { parseSilenceSeconds, silenceTag, stripMusicTags } from "@/lib/guided/tags";

/** Marcas de voz/som aceitas no texto das falas, mais as de música (que dividem a fala em partes; ver lib/guided/tags.ts). */
export const GUIDED_MARKS = ["[breath]", "[sigh]", "[moan]", "[moan_loud]", "[moan_whisper]", "[pause]", "[playmusic]", "[pausemusic]"] as const;
const MARK_NAMES = "breath|sigh|moan_loud|moan_whisper|moan|pause|playmusic|pausemusic";
const MARK_RE = new RegExp(`\\[(${MARK_NAMES})\\]`, "g");
/** `[pauseXs]` (X = segundos, silêncio feito pelo player; só o admin usa, a IA não): qualquer marca com número, o valor é conferido depois. */
const SILENCE_RE = /\[\s*pause\s*([-+]?\d[\d.,]*)\s*s\s*\]/gi;
const SOUND_RE = /\[(breath|sigh|moan|moan_loud|moan_whisper)\]/g;
/** No máximo quantos sons ([breath]/[sigh]/[moan*]) por fala, para não virar caricatura. */
export const GUIDED_MAX_SOUNDS = 2;

/** Tamanho máximo (caracteres) de cada tipo de fala depois da limpeza (o banco aceita até 800). */
export const GUIDED_MAX_CHARS: Record<GuidedLineKind, number> = {
  intro: 700,
  instrucao: 420,
  incentivo: 200,
  brinquedo: 260,
  transicao: 280,
  final: 420,
  continuar: 110,
  pular: 130,
};

/** Estilo do texto por nível (a mesma gradação dos contos: 1 = leve/média, 2 = intensa). */
export const GUIDED_LEVEL_STYLE: Record<GuidedLevel, string> = {
  1: `Nível 1 (sensual): sugestivo, elegante e quente. SEM baixo calão e SEM termos anatômicos crus (nada de nomes vulgares de genitais nem de atos). Diga o que fazer com clareza, mas por imagens e verbos delicados ("desça beijando até entre as coxas dela", "deixe que ela sinta você por inteiro", "encaixem os corpos devagar").`,
  2: `Nível 2 (intenso, bem explícito): linguagem crua, suja e direta, em português do Brasil, com muito baixo calão, como numa narração de tesão sem filtro. Use os nomes vulgares sem pudor: pau, rola, buceta, boceta, bunda, peito, gozar, gozo, meter, foder, chupar, estocada, melada, duro como pedra. Atos concretos e sem rodeios (quem faz o quê, em quem, onde e como), com ritmo, calor e detalhe físico (molhada, latejando, bem fundo, até o talo). Palavrão em quase toda fala, sempre como tesão e entrega entre os dois, nunca como desprezo ou humilhação. Ex. do tom: "chupa ela bem devagar, deixa a buceta dela toda melada", "mete fundo nela, até o talo, e olha ela rebolar no seu pau", "come ela gostoso, sem pressa, ouvindo ela gemer", "agora goza nela, bem fundo, quero ver vocês dois gozando juntos".`,
};

/** Gemidos por nível: o nível 1 só tem os baixinhos e sussurrados; o 2 pode ter mais e, raramente, o alto. */
export const GUIDED_LEVEL_SOUNDS: Record<GuidedLevel, string> = {
  1: `Gemidos neste nível: só [moan] (baixinho) e [moan_whisper] (sussurrado, íntimo), com muita parcimônia (no máximo 1 em cada 5 falas). NUNCA use [moan_loud].`,
  2: `Gemidos neste nível: [moan], [moan_whisper] e, mais raramente, [moan_loud] (alto, forte; no máximo 1 em cada 6 falas). Use mais gemidos que no nível 1, mas sempre curtos e um a um, nunca empilhados.`,
};

/**
 * Quem fala e como (vale para os dois níveis e para TODOS os tipos de fala). Estilo "versão 2" (dez/2026): a narração
 * anterior soava robótica (ordens de manual, "ele faça / ela faça", sempre o mesmo molde). Referências da própria dona do
 * produto: conversa natural, narradora presente, pontuação pensada para o TTS.
 */
export const GUIDED_VOICE = `Você escreve as falas de uma narradora que guia um casal adulto (um homem e uma mulher) durante o sexo, em tempo real, em áudio. Ela está PRESENTE, assistindo: é uma voyeur elegante, sente prazer em ver os dois se entregando e deixa isso aparecer na voz, comentando o que vê e sente ("adoro ver vocês assim", "nossa, que delícia de ver") no meio das instruções.

Como escrever (as falas serão LIDAS EM VOZ ALTA por um sintetizador; precisam soar como uma pessoa de verdade conversando):
- Linguagem natural, espontânea, de conversa. Nada de construção formal, de manual ou de texto escrito; palavras simples, do dia a dia.
- Frases de tamanho variado, curtas e médias, nada que impeça de respirar. Cada fala com uma estrutura diferente das outras: uma começa com uma ordem, outra com um comentário, outra com uma pergunta.
- Transições naturais, sem conectivos de redação ("além disso", "por outro lado", "desta forma", "dessa maneira"), sem conclusão previsível e sem repetir a mesma informação com outras palavras.
- Endereçamento variado: "vocês" (os dois), "você" (quem faz) e "ele"/"ela" só quando for preciso para dizer quem faz o quê. NUNCA encadeie "ele faça… ela faça…" nem repita o mesmo molde de ordem. Para quem faz, use verbos no imperativo variados e naturais ("fiquem", "coloque", "comecem", "segure", "deixe ela guiar").
- Emoção e prazer contidos na voz, sem exagero nem teatro. Fale baixo, perto do ouvido.
- Pontuação pensada para a voz: vírgula para pausa curta; ponto para separar ideias; reticências "…" (UM caractere só, nunca três pontos) apenas com intenção (suspense, prazer, pausa expressiva); duas seguidas "……" só para uma pausa longa e rara; interrogação para envolver ("tá gostando?"); exclamação com moderação. Nada de "!!!", "?!" nem pausas artificiais.
- Marcas de voz do sintetizador, com moderação e VARIADAS (no máximo ${GUIDED_MAX_SOUNDS} sons por fala; a maioria das falas sem som algum; não ponha a mesma marca em todas): [breath] (respiração), [sigh] (suspiro), [moan] (gemido baixinho de quem está gostando de assistir), [moan_loud] (gemido de prazer alto), [moan_whisper] (gemido sussurrado) e [pause] (pausa curta entre frases). Ponha o som perto de uma interjeição curta ("Ah… [moan_whisper]"). Nenhuma outra marca, tag ou instrução de cena.
- Proibido o jeito robótico: começar várias falas do mesmo jeito, listar passos, explicar o óbvio, fechar toda fala com a mesma frase de efeito, palavras difíceis.
- Nunca diga quanto tempo falta nem conte números; não descreva o aplicativo nem a música (exceto na introdução, que avisa que vai colocar uma música).`;

/**
 * Exemplos de ESTILO por tipo de fala (nunca para copiar). Neutros de propósito: valem para os dois níveis, e o tom de cada
 * nível vem de GUIDED_LEVEL_STYLE. A introdução 1 e a instrução 1 são referências escritas pela dona do produto.
 */
export const GUIDED_STYLE_EXAMPLES: Record<Exclude<GuidedLineKind, "brinquedo">, readonly string[]> = {
  intro: [
    "Oi[breath], que bom que vocês me chamaram, sério!… No começo eu fiquei sem graça, mas vocês insistiram tanto que não aguentei! Então, como convidada, vou fazer uma proposta: eu só assisto o show de vocês, tudo bem? Eu digo, e vocês fazem… Enquanto me preparo e coloco uma música, podem ir se deitando na cama… Até que enfim vou ver ao vivo o que estava no meu imaginário! Só vou colocar a música antes… [playmusic] Pronto!…",
    "Oi, vocês dois! [breath] Eu vou só olhar, tá? Fica tranquilo, ninguém precisa ter pressa aqui. Eu vou dizendo, e vocês vão fazendo, do jeitinho de vocês. Enquanto eu ajeito a música, vão chegando mais perto um do outro… [playmusic] Pronto, agora sim. Vamos começar?",
    "Que bom ter vocês aqui. Sabe que eu esperei por isso? Fiquem à vontade, bem pertinho, ainda vestidos… eu cuido do resto. Só um segundo, vou colocar uma música [playmusic] e a gente começa.",
  ],
  instrucao: [
    "Fiquem de frente, bem pertinho um do outro, ainda vestidos… Coloque as mãos no rosto dela, e você, a mão na nuca dele. Comecem a se beijar bem devagar, sem pressa. [breath] Adoro ver vocês começando assim.",
    "Agora ela se deita de costas, isso, e ele vem por cima, apoiado nos braços. Olhem um pro outro antes de qualquer coisa. Aí, bem devagar, vocês se encaixam… nossa, que lindo de ver.",
    "Ele senta na beirada da cama, costas retas. E ela, de joelhos na frente dele, as mãos nas coxas dele. Olho no olho, viu? Podem ir no tempo de vocês, eu só olho.",
  ],
  incentivo: [
    "Isso, assim mesmo… vai com calma.",
    "Olha nos olhos dele agora. [breath] Hum, que delícia de ver.",
    "Ela tá adorando, dá pra perceber. Não parem.",
    "Mais devagar, isso… sintam a respiração um do outro.",
  ],
  continuar: ["Continuem…", "Não parem. [breath]", "Assim, bem devagar…", "Isso, assim mesmo.", "Hum, continuem desse jeito."],
  pular: ["Ok, vamos seguir na brincadeira…", "Tudo bem, vamos para outra…", "Sem problema, a gente muda. Vem comigo.", "Hum, tá bom… vamos ver o que vem agora."],
  transicao: [
    "Muito bem, vocês dois. Agora vamos mudar um pouquinho a brincadeira… [breath] Podem parar um segundo e se olhar.",
    "Respirem fundo… isso. Estou adorando o que vejo. Vamos para outra posição, sem pressa.",
    "Quero ver vocês de outro jeito agora. Troquem de lugar, devagar.",
  ],
  final: [
    "Vocês foram lindos de ver. [sigh] Agora fiquem assim, bem juntinhos, sem pressa. Deixem a respiração voltar… foi uma delícia estar com vocês.",
    "Pronto… agora é só abraço. Fiquem aí, coladinhos, o quanto quiserem. Obrigada por me deixarem assistir.",
    "Que final bonito. [pause] Descansem, riam um pouco, se beijem de novo. Eu fico quietinha por aqui, só admirando.",
  ],
};

/** Intro escrita pela dona do produto, só como texto de exemplo na tela de admin (nunca gravada no banco). */
export const GUIDED_INTRO_EXAMPLE = GUIDED_STYLE_EXAMPLES.intro[0];

const examplesBlock = (kind: Exclude<GuidedLineKind, "brinquedo">, title: string) =>
  `Exemplos de ESTILO de ${title} (para ver o jeito, NÃO copie as palavras nem o molde):\n${GUIDED_STYLE_EXAMPLES[kind].map((e) => `  • ${e}`).join("\n")}`;

/** Exigência de variedade dentro do lote (reforçada pelo filtro de lib/guided/variety.ts). */
export const GUIDED_VARIETY = `Variedade OBRIGATÓRIA dentro do lote: nenhuma fala começa com as mesmas três palavras de outra, nenhuma frase se repete, e os formatos mudam de uma fala para outra (uma pergunta, um comentário, uma ordem curta, uma observação sobre o que ela vê). Não repita o mesmo som ([breath], [moan]…) em todas.`;

/** Regras próprias do Prazer Guiado: só restringem (as SAFETY_RULES continuam valendo por inteiro). */
export const GUIDED_SAFETY = `Regras do Prazer Guiado (somam às obrigatórias, nunca as substituem):
- O casal que ouve é de dois adultos que escolheram juntos esta experiência. Trate os dois como adultos; nunca mencione idade jovem, escola, uniforme ou qualquer coisa que lembre menores.
- Consentimento e cuidado o tempo todo: convide, não obrigue; lembre de vez em quando que podem ir mais devagar, trocar ou parar quando quiserem. Nada de dor, sufocamento/asfixia, tapas fortes, humilhação, coerção ou álcool/drogas.
- Bater só existe no brinquedo "chicote / palmada" (quando o casal o escolheu): palmadas ou chicotadas LEVES, de brincadeira, com a força combinada antes, aos poucos, com olhar e pergunta, parando na hora se um pedir. Nunca para machucar: sem dor como objetivo, sem marcas, sem humilhação de verdade, sem amarrar nem prender. Fora desse brinquedo, nada de bater.
- Anal e estímulo no ânus (dele ou dela) só com muito lubrificante, calma e o sim de quem recebe; quem faz avança só quando o outro pedir, e para quando ele ou ela quiser. Unha curta e limpeza são bem-vindas, dita uma vez, sem sermão.
- Segurança física: no chuveiro, pé firme e cuidado com o piso; brinquedos só os que o casal tem, limpos e no uso normal.
- Não cite pessoas reais ou famosas, marcas, nem nomes do casal.`;

const SYSTEM = [GUIDED_VOICE, SAFETY_RULES, ACTS_CONSENT, GUIDED_SAFETY].join("\n\n");

export type GuidedActPromptInput = {
  name: string;
  phase: GuidedPhase;
  description: string;
  /** Brinquedos que combinam (rótulos entram no prompt só como contexto). */
  toys?: readonly string[];
};

/**
 * Só no ato final: a sessão termina nele, então não há despedida geral depois. As falas levam ao clímax, ao ápice e ao
 * relaxamento logo depois, sem encerrar a sessão nem se despedir (o fim vem do próprio ato).
 */
export const GUIDED_FINALE_RULES = `
Este é o ATO FINAL da sessão: o clímax acontece aqui. A instrução posiciona os dois e já conduz a tensão até o ápice. Os incentivos acompanham a subida (cada vez mais perto, segura, deixa chegar), o ápice em si (a narradora vibra junto, sem exagero) e o relaxamento logo depois (o corpo mole, o fôlego voltando, um carinho, um beijo). Cuide do consentimento: quem faz avisa e quem recebe quer. NÃO se despeça, NÃO encerre a sessão, NÃO agradeça nem diga "fim", "terminamos" ou "até a próxima": o ato termina por si só.`;

type JsonSchema = { name: string; schema: object };

const stringArray = (count: number) => ({ type: "array", items: { type: "string" }, minItems: count, maxItems: count });

export type GuidedLinesPrompt = {
  messages: { role: "system" | "user"; content: string }[];
  jsonSchema: JsonSchema;
};

/**
 * Os dois chicotes ("chicote_ele_nela": ele bate nela; "chicote_ela_nele": ela bate nele) têm falas próprias. O sentido
 * vem do id e do rótulo; esta regra mantém o clima: brincadeira consensual, leve e combinada (as SAFETY_RULES e o
 * GUIDED_SAFETY continuam valendo por inteiro).
 */
export const CHICOTE_RULES = ` Para "chicote_ele_nela" quem bate é ELE, nela; para "chicote_ela_nele" quem bate é ELA, nele: a fala nunca troca o sentido. Chicote/palmada é brincadeira consensual e de intensidade moderada: palmadas e chicotadas LEVES, combinadas antes ("só de leve, tá?"), aos poucos, com olhar e pergunta ("assim está bom?", "mais devagar?"), e para na hora se um pedir. Sem dor como objetivo, sem humilhação de verdade, sem marcas nem ferimento, sem amarrar nem prender.`;

type PoolCounts = { intro: number; transicao: number; brinquedo: number; continuar: number; pular: number };

/** Falas de UM ato (ou passo de aquecimento) num nível: instruções + incentivos. */
export function buildGuidedActLinesPrompt(input: { act: GuidedActPromptInput; level: GuidedLevel; counts?: { instrucao: number; incentivo: number } }): GuidedLinesPrompt {
  const counts = input.counts ?? GUIDED_LINE_COUNTS.act;
  const { act } = input;
  const warmup = act.phase === "aquecimento";
  const finale = act.phase === "final";
  const user = `Escreva as falas da narradora do Prazer Guiado para este ${warmup ? "passo do aquecimento" : finale ? "ato final" : "ato"}.
${warmup ? "Passo do aquecimento" : finale ? "Ato final" : "Ato"}: ${act.name}
O que acontece (escrito por nós; siga a posição e o clima): ${act.description || act.name}
${warmup ? "No aquecimento o casal ainda está se despindo: não antecipe o sexo, foque no passo." : ""}
Se a descrição trouxer marcações "Nível 1:" e "Nível 2:", siga SÓ a do nível pedido abaixo.${finale ? GUIDED_FINALE_RULES : ""}

${GUIDED_LEVEL_STYLE[input.level]}
${GUIDED_LEVEL_SOUNDS[input.level]}

${examplesBlock("instrucao", "instrução")}

${examplesBlock("incentivo", "incentivo")}

Devolva JSON com:
- "instructions": EXATAMENTE ${counts.instrucao} versões diferentes da instrução de abertura (2 a 4 frases, até ${GUIDED_MAX_CHARS.instrucao} caracteres): explica como se posicionar e o que fazer${finale ? ", conduzindo os dois até o clímax" : ""}, com a narradora presente comentando o que vê e sente. Só UMA delas toca por sessão.
- "encouragements": EXATAMENTE ${counts.incentivo} incentivos curtos e diferentes entre si (1 ou 2 frases, até ${GUIDED_MAX_CHARS.incentivo} caracteres), ditos no meio do ${warmup ? "passo" : "ato"}: ${finale ? "a tensão subindo, o ritmo, a respiração, deixar chegar, e depois do ápice o corpo relaxando, o fôlego voltando, o carinho" : "ritmo, respiração, olhar, ajustar o movimento, elogio de quem está assistindo"}.

${GUIDED_VARIETY}`;
  return {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    jsonSchema: {
      name: "guided_act_lines",
      schema: {
        type: "object",
        properties: { instructions: stringArray(counts.instrucao), encouragements: stringArray(counts.incentivo) },
        required: ["instructions", "encouragements"],
        additionalProperties: false,
      },
    },
  };
}

/**
 * Falas do banco geral num nível: introduções, transições, falas por brinquedo, preenchimento (`continuar`) e
 * "pular". `kinds` limita o pedido a alguns tipos (padrão: todos).
 */
export function buildGuidedPoolLinesPrompt(input: { level: GuidedLevel; counts?: PoolCounts; kinds?: readonly GuidedPoolKind[] }): GuidedLinesPrompt {
  const counts = input.counts ?? GUIDED_LINE_COUNTS.pool;
  const kinds = new Set<GuidedPoolKind>(input.kinds?.length ? input.kinds : GUIDED_POOL_KINDS);
  const toys = GUIDED_TOYS.map((t) => `"${t.id}" (${t.label})`).join(", ");
  const toyProps = Object.fromEntries(GUIDED_TOYS.map((t) => [t.id, stringArray(counts.brinquedo)]));

  const spec: Record<GuidedPoolKind, { key: string; text: string; schema: object }> = {
    intro: {
      key: "intros",
      text: `"intros": EXATAMENTE ${counts.intro} introduções diferentes (3 a 6 frases, até ${GUIDED_MAX_CHARS.intro} caracteres): a narradora chega animada, sem dizer o nome, brinca que ia só assistir, diz que vai guiar os dois ("eu digo, vocês fazem"), pede que se ajeitem bem perto, ainda vestidos, e que podem parar quando quiserem. Ela AVISA que vai colocar uma música e a música entra com a marca [playmusic] no momento exato, seguida de um "pronto" ou parecido. Use [playmusic] UMA vez por introdução, no meio ou perto do fim, nunca no começo. Introdução é a fala mais viva e animada: pode ter exclamação (com moderação).`,
      schema: stringArray(counts.intro),
    },
    transicao: {
      key: "transitions",
      text: `"transitions": EXATAMENTE ${counts.transicao} transições curtas (1 ou 2 frases, até ${GUIDED_MAX_CHARS.transicao} caracteres) para mudar de posição sem perder o ritmo, sem citar qual vem.`,
      schema: stringArray(counts.transicao),
    },
    brinquedo: {
      key: "toys",
      text: `"toys": para CADA brinquedo (${toys}), EXATAMENTE ${counts.brinquedo} falas (1 ou 2 frases, até ${GUIDED_MAX_CHARS.brinquedo} caracteres) convidando a usar aquele brinquedo no ato em curso, sem citar posição.${CHICOTE_RULES}`,
      schema: { type: "object", properties: toyProps, required: GUIDED_TOYS.map((t) => t.id), additionalProperties: false },
    },
    continuar: {
      key: "continues",
      text: `"continues": EXATAMENTE ${counts.continuar} falas de preenchimento (até ${GUIDED_MAX_CHARS.continuar} caracteres, de 2 a 8 palavras): a narradora só mantém o casal no ritmo, sem citar posição, parte do corpo nem ato, para valer em QUALQUER momento. Ex. de jeito: "Continuem…", "Não parem [breath]", "Assim, bem devagar…", "Isso, assim mesmo." Todas diferentes, começos diferentes.`,
      schema: stringArray(counts.continuar),
    },
    pular: {
      key: "skips",
      text: `"skips": EXATAMENTE ${counts.pular} frases curtas (até ${GUIDED_MAX_CHARS.pular} caracteres) que a narradora diz quando o casal quer ir logo para o próximo momento, sem culpa nem cobrança: "Ok, vamos seguir na brincadeira…", "Tudo bem, vamos para outra…". Leves, sem citar o que vem.`,
      schema: stringArray(counts.pular),
    },
  };
  const active = GUIDED_POOL_KINDS.filter((k) => kinds.has(k));
  const examples = active
    .filter((k): k is Exclude<GuidedPoolKind, "brinquedo"> => k !== "brinquedo")
    .map((k) => examplesBlock(k, { intro: "introdução", transicao: "transição", continuar: "preenchimento", pular: "pular" }[k]))
    .join("\n\n");
  const user = `Escreva as falas GERAIS da narradora do Prazer Guiado (valem para qualquer sessão).

${GUIDED_LEVEL_STYLE[input.level]}
${GUIDED_LEVEL_SOUNDS[input.level]}

${examples}

Devolva JSON com:
${active.map((k) => `- ${spec[k].text}`).join("\n")}

${GUIDED_VARIETY}`;
  return {
    messages: [
      { role: "system", content: SYSTEM },
      { role: "user", content: user },
    ],
    jsonSchema: {
      name: "guided_pool_lines",
      schema: {
        type: "object",
        properties: Object.fromEntries(active.map((k) => [spec[k].key, spec[k].schema])),
        required: active.map((k) => spec[k].key),
        additionalProperties: false,
      },
    },
  };
}

/**
 * Limpa uma fala vinda da IA (ou editada no admin): tira tags HTML/SSML, marcas desconhecidas, aspas e travessões nas
 * pontas, emojis, pontuação excessiva ("!!!", "...") e espaços repetidos; normaliza as marcas aceitas; deixa no máximo
 * GUIDED_MAX_SOUNDS sons; corta no limite do tipo (em fim de frase quando possível). Marcas de música ([playmusic] /
 * [pausemusic]) ficam, exceto em "pular" (a fala de pular não toca música). Vazio = "".
 */
export function normalizeGuidedLine(raw: unknown, kind: GuidedLineKind): string {
  if (typeof raw !== "string") return "";
  let t = raw
    .replace(/<[^>]*>/g, " ")
    // [pauseXs] válida vira a forma canônica ([pause2.5s], sem espaço, com ponto); fora de 1–60 s é descartada (o admin é
    // avisado antes, em saveGuidedLine; aqui nada quebra).
    .replace(SILENCE_RE, (_, n: string) => {
      const sec = parseSilenceSeconds(n);
      return sec === null ? " " : ` ${silenceTag(sec)} `;
    })
    .replace(new RegExp(`\\[\\s*(${MARK_NAMES})\\s*\\]`, "gi"), (_, m: string) => `[${m.toLowerCase()}]`)
    .replace(new RegExp(`\\[(?!(?:${MARK_NAMES}|pause\\d+(?:\\.\\d+)?s)\\])[^\\]]*\\]`, "g"), " ")
    .replace(/[\p{Extended_Pictographic}‍️]/gu, "")
    .replace(/\.{3,}/g, "…")
    .replace(/…{4,}/g, "………")
    .replace(/!{2,}/g, "!")
    .replace(/\?{2,}/g, "?")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[—–\-"“”«»'*\s]+/, "")
    .replace(/[—–\-"“”«»'*\s]+$/, "")
    .trim();
  if (kind === "pular") t = stripMusicTags(t);
  let sounds = 0;
  t = t
    .replace(SOUND_RE, (m) => (++sounds > GUIDED_MAX_SOUNDS ? "" : m))
    .replace(/(\[pause\]\s*){2,}/g, "[pause] ")
    .replace(/\s+/g, " ")
    .trim();
  const max = GUIDED_MAX_CHARS[kind];
  if (t.length > max) {
    const cut = t.slice(0, max);
    const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "), cut.lastIndexOf("… "));
    t = (end > max * 0.5 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "")).trim();
  }
  // Nunca fica uma marca pela metade (corte ou colchete aberto solto): seria lida em voz alta.
  t = t.replace(/\[[^\]]*$/, "").trim();
  // Só marcas, sem fala: não serve.
  if (!t.replace(MARK_RE, "").replace(SILENCE_RE, "").replace(/[\s.,!?…]/g, "")) return "";
  return t;
}

/**
 * Texto de uma fala EDITADA: se o texto enviado é igual (bruto) ao já gravado, nada muda (não renormaliza, para não
 * apagar o áudio de uma fala antiga só porque a limpeza de hoje a escreveria diferente: o admin usa saveGuidedLine também
 * para só publicar/despublicar). Senão, o texto limpo; `null` se a limpeza deixar a fala vazia.
 */
export function resolveGuidedLineEdit(raw: string, stored: string, kind: GuidedLineKind): { text: string; changed: boolean } | null {
  if (raw === stored) return { text: stored, changed: false };
  const text = normalizeGuidedLine(raw, kind);
  if (!text) return null;
  return { text, changed: text !== stored };
}

export type GeneratedGuidedLine = { kind: GuidedLineKind; toy: string | null; text: string };

/**
 * Nível 1 (sensual) não pode ter baixo calão nem nome cru/anatômico de genitais e atos. A IA às vezes escorrega; esta
 * lista barata (palavra inteira, sem acento, com as flexões comuns) pega o grosso. Não substitui a revisão humana.
 *
 * Decisões sobre palavras ambíguas (dez/2026): "rola" e "mete" também são verbos comuns ("rola por cima", "se mete com
 * carinho"), então só barram no sentido cru: "rola" como substantivo (precedido de artigo/possessivo: "a rola", "sua rola")
 * e "mete" seguido de objeto/modo do ato ("mete nela", "mete fundo", "mete tudo", "mete devagar", "mete com força").
 * "metendo", "meteu", "boquete", "mamar/mamada", "bunda", "goza*", "xana", "tesão" e "gostosa" ficam sempre barradas:
 * no nível 1 a narradora usa imagens ("deixe ela sentir você", "que delícia de ver"). "Gostoso" no masculino e "mama"
 * sozinha não são barradas (são comuns fora do contexto sexual).
 */
const LEVEL1_FORBIDDEN = new RegExp(
  `\\b(${[
    "buceta\\w*", "boceta\\w*", "xoxota\\w*", "xereca\\w*", "perereca\\w*", "grelo\\w*", "xana", "xanas",
    "pica", "picas", "picao", "piroca\\w*", "caralh\\w*", "rolas", "pau", "paus", "cacete\\w*", "pinto", "pintos", "bilau\\w*", "jeba\\w*",
    "porra\\w*", "fod\\w*", "foda\\w*", "trepa\\w*", "trepar", "puta\\w*", "putinha\\w*", "vadia\\w*", "cu", "cus", "cuzinho\\w*", "rabo\\w*", "bunda\\w*",
    "chupa\\w*", "chupe\\w*", "chupou", "metendo", "meteu", "socar", "soca", "socando", "punheta\\w*", "siririca\\w*", "boquete\\w*",
    "mamar", "mamada\\w*", "mamando", "goz[aoe]\\w*", "tesao", "tesoes", "gostosa\\w*", "gostosinha\\w*",
    "penis", "vagina\\w*", "vulva\\w*", "clitoris", "clitoriano\\w*", "anus", "anal", "glande\\w*", "testicul\\w*", "escroto\\w*",
  ].join("|")})\\b`,
  "i",
);

/** Sentidos crus de palavras que também são verbos comuns (ver a nota acima). */
const LEVEL1_CONTEXT = new RegExp(
  [
    "\\b(?:a|na|da|pela|uma|essa|esta|aquela|dessa|nessa|sua|minha|tua|dele)\\s+rola\\b",
    "\\bmete(?:s)?\\s+(?:nela|nele|tudo|fundo|forte|devagar|dentro|com\\s+for[cç]a)\\b",
    "\\bmeter\\s+(?:nela|nele|tudo|fundo|dentro)\\b",
  ].join("|"),
  "i",
);

const stripAccents = (t: string) => t.normalize("NFD").replace(/\p{M}/gu, "");

/** A fala tem palavra proibida no nível 1? (sempre false no nível 2). */
export function violatesGuidedLevel(text: string, level: GuidedLevel): boolean {
  if (level !== 1) return false;
  const plain = stripAccents(text.replace(/\[[a-z0-9_.-]+\]/g, " ")).toLowerCase();
  return LEVEL1_FORBIDDEN.test(plain) || LEVEL1_CONTEXT.test(plain);
}

/** Separa as falas aceitas das que violam o nível (descartadas na geração e contadas em `rejected`). */
export function filterGuidedLevel<T extends { text: string }>(lines: readonly T[], level: GuidedLevel): { kept: T[]; rejected: T[] } {
  const kept: T[] = [];
  const rejected: T[] = [];
  for (const l of lines) (violatesGuidedLevel(l.text, level) ? rejected : kept).push(l);
  return { kept, rejected };
}

const listOf = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/**
 * Limpa uma fala GERADA: normaliza, no nível 1 troca o gemido alto pelo baixinho (o alto é só do 2) e tira marca de música
 * de tudo que não é introdução (a IA só põe [playmusic] na introdução; o admin pode pôr nas outras à mão) e qualquer
 * [pauseXs] (silêncio é só do admin).
 */
function generated(raw: unknown, kind: GuidedLineKind, level: GuidedLevel): string {
  // [pauseXs] é só do admin: se a IA escrever uma, ela sai (a fala segue sem o silêncio).
  let t = normalizeGuidedLine(typeof raw === "string" ? raw.replace(SILENCE_RE, " ") : raw, kind);
  if (level === 1) t = t.replace(/\[moan_loud\]/g, "[moan]");
  if (kind !== "intro") t = normalizeGuidedLine(stripMusicTags(t), kind);
  return t;
}

/** Falas de um ato a partir do JSON da IA (já parseado), limpas e sem repetidas. */
export function parseGuidedActLines(raw: unknown, level: GuidedLevel = 2): GeneratedGuidedLine[] {
  const r = (raw ?? {}) as { instructions?: unknown; encouragements?: unknown };
  return dedupe([
    ...listOf(r.instructions).map((t) => ({ kind: "instrucao" as const, toy: null, text: generated(t, "instrucao", level) })),
    ...listOf(r.encouragements).map((t) => ({ kind: "incentivo" as const, toy: null, text: generated(t, "incentivo", level) })),
  ]);
}

/** Falas do banco geral a partir do JSON da IA (já parseado). Brinquedo desconhecido é ignorado. */
export function parseGuidedPoolLines(raw: unknown, level: GuidedLevel = 2): GeneratedGuidedLine[] {
  const r = (raw ?? {}) as { intros?: unknown; transitions?: unknown; toys?: Record<string, unknown>; continues?: unknown; skips?: unknown };
  const toys = r.toys && typeof r.toys === "object" ? r.toys : {};
  return dedupe([
    ...listOf(r.intros).map((t) => ({ kind: "intro" as const, toy: null, text: generated(t, "intro", level) })),
    ...listOf(r.transitions).map((t) => ({ kind: "transicao" as const, toy: null, text: generated(t, "transicao", level) })),
    ...GUIDED_TOYS.flatMap((toy) => listOf(toys[toy.id]).map((t) => ({ kind: "brinquedo" as const, toy: toy.id as string, text: generated(t, "brinquedo", level) }))),
    ...listOf(r.continues).map((t) => ({ kind: "continuar" as const, toy: null, text: generated(t, "continuar", level) })),
    ...listOf(r.skips).map((t) => ({ kind: "pular" as const, toy: null, text: generated(t, "pular", level) })),
  ]);
}

function dedupe(lines: GeneratedGuidedLine[]): GeneratedGuidedLine[] {
  const seen = new Set<string>();
  return lines.filter((l) => {
    const key = `${l.kind}|${l.toy ?? ""}|${l.text.toLowerCase()}`;
    if (!l.text || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Rótulo humano de um brinquedo (re-exportado para as telas de admin). */
export { toyLabel };
