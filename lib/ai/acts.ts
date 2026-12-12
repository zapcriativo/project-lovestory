// Atos e posições da cena íntima na geração com IA (escolhidos pelo admin no formulário "Gerar com IA").
// Módulo PURO (sem server-only, sem dependências de servidor): o formulário (cliente) importa ACT_OPTIONS e
// defaultActs; o servidor usa o resto (prompts de texto, análise da cena e escolha da pose das imagens).
//
// Cada ato tem:
//  - id estável (vai em GenerationSettings.acts, no JSON da IA e no resultado da cena íntima);
//  - rótulo em português para o formulário e o grupo ("oral" | "posicao");
//  - a descrição que entra no prompt do TEXTO, por intensidade: leve = insinuado (elipse, sem detalhe e sem baixo
//    calão; pode dizer "penetrou"/"me penetrou"); media = explícito moderado, vocabulário polido; intensa = explícito e direto, coloquial
//    do Brasil ("meteu", "fodeu"; pênis variando entre rola, pau e pica); sons e falas sempre NARRADOS, sem onomatopeia;
//  - as posições de imagem (lib/ai/poses.ts) coerentes com o ato. Sexo oral NUNCA vira imagem com contato genital:
//    as poses mapeadas são as mais artísticas (beijos pelo corpo, corpos entrelaçados), dentro das regras das imagens
//    íntimas (lib/venice/intimate-prompt.ts). O texto ganha detalhe; a imagem não.
//
// Regras de segurança (valem para todos os atos): só adultos, consentimento claro e entusiasmado, sem coerção.
// Estão em SAFETY_RULES (prompts.ts) e são repetidas no bloco dos atos.

import { INTENSA_ARC } from "@/lib/ai/length";

export type ActGroup = "oral" | "posicao" | "trio";

export type ActIntensity = "leve" | "media" | "intensa";

export type Act = {
  id: string;
  group: ActGroup;
  /** Rótulo no formulário (pt-BR). */
  label: string;
  /** Descrição por intensidade, em português, para o prompt do texto. */
  text: Record<ActIntensity, string>;
  /** Poses de imagem (ids de lib/ai/poses.ts) que combinam com o ato, da melhor para a menos boa. */
  poses: readonly string[];
};

export const ACT_GROUP_LABELS: Record<ActGroup, string> = { oral: "Sexo oral", posicao: "Posições", trio: "Ménage (a três)" };

export const ACTS: readonly Act[] = [
  {
    id: "oral_ela",
    group: "oral",
    label: "Sexo oral nela",
    text: {
      leve: "Ele beija o corpo dela, desce devagar pelo ventre e pelas coxas enquanto o desejo cresce; o que vem depois é só insinuado (corte de cena ou elipse), sem descrever o ato.",
      media: "Ele desce pelo corpo dela, beija as coxas e a leva ao prazer com a boca e a língua; descreva com sensualidade e clareza, em linguagem direta mas polida (sexo oral, língua, prazer, ela se contorcendo).",
      intensa:
        "Ele abre as pernas dela e começa a chupá-la, sem pressa: língua, lábios, ritmo, as mãos dela no cabelo dele, a respiração e os sons dela, ela pedindo mais até quase gozar na boca dele. Linguagem direta e coloquial.",
    },
    poses: ["kisses_down_the_body", "leaning_over"],
  },
  {
    id: "oral_ele",
    group: "oral",
    label: "Sexo oral nele",
    text: {
      leve: "Ela beija o peito e a barriga dele, desce devagar e o desejo cresce; o que vem depois é só insinuado (corte de cena ou elipse), sem descrever o ato.",
      media: "Ela desce pelo corpo dele e o leva ao prazer com a boca e a língua; descreva com sensualidade e clareza, em linguagem direta mas polida (sexo oral, boca, prazer, ele se rendendo).",
      intensa:
        "Ela se ajoelha entre as pernas dele e começa a chupar a rola dele: boca, língua, a mão ajudando, o ritmo, o prazer dele (narrado, sem onomatopeia), ele segurando o cabelo dela com carinho e dizendo que está quase lá. Linguagem direta e coloquial.",
    },
    poses: ["kisses_down_the_body", "propped_on_elbow"],
  },
  {
    id: "oral_69",
    group: "oral",
    label: "69",
    text: {
      leve: "Os dois se deitam em sentidos opostos, entre beijos e carícias cada vez mais ousados; o resto é só insinuado (elipse), sem descrever o ato.",
      media: "Os dois se deitam em sentidos opostos e se dão prazer ao mesmo tempo, com a boca; descreva com sensualidade e clareza, em linguagem direta mas polida, mostrando o ritmo e a entrega dos dois.",
      intensa:
        "Os dois se viram em um 69: ela por cima dele (ou ele por cima dela) e cada um chupa o outro ao mesmo tempo, o prazer abafado contra a pele, o ritmo se acertando, a vontade de continuar até o limite. Linguagem direta e coloquial.",
    },
    poses: ["legs_entwined", "on_top_kiss"],
  },
  {
    id: "missionario",
    group: "posicao",
    label: "Missionário",
    text: {
      leve: "Ele deita sobre ela, entre beijos, olhares e corpos colados; o encontro dos dois é insinuado, com elipse, sem detalhe.",
      media: "Ela deitada de barriga para cima e ele por cima, olho no olho, os corpos encaixados num ritmo lento que vai ficando mais fundo; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela deitada de costas, as pernas abertas e enroscadas nele, que mete nela devagar e olhando nos olhos, e depois mais fundo e mais rápido, o pau dele entrando todo, ela puxando ele pelas costas, pedindo mais. Linguagem direta e coloquial.",
    },
    poses: ["leaning_over", "on_top_kiss", "face_to_face"],
  },
  {
    id: "de_quatro",
    group: "posicao",
    label: "De quatro",
    text: {
      leve: "Ele a abraça por trás, os dois de joelhos na cama, entre beijos no pescoço e mãos na cintura; o resto é insinuado, com elipse.",
      media: "Ela de quatro na cama e ele atrás, as mãos firmes na cintura dela, o ritmo crescendo; descreva com clareza e sensualidade, vocabulário polido.",
      intensa:
        "Ele a coloca de quatro, segura o cabelo dela (com cuidado e com o consentimento dela) e começa a meter com força nela, a pica dele entrando e saindo, ela empinando a bunda, pedindo mais forte, os corpos batendo, ela gemendo bem alto (narrado, sem onomatopeia). Linguagem direta e coloquial.",
    },
    poses: ["kneeling_behind", "window_from_behind"],
  },
  {
    id: "mulher_por_cima",
    group: "posicao",
    label: "Mulher por cima (cavalgando)",
    text: {
      leve: "Ela monta nele, os dois rindo e se beijando, as mãos dele na cintura dela; o resto é insinuado, com elipse.",
      media: "Ele deitado e ela por cima, cavalgando no ritmo que quer, as mãos dele nos quadris dela; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ele deitado e ela sentando nele, cavalgando no ritmo que quer, rebolando, os peitos balançando, ele apertando os quadris e a bunda dela e dizendo como ela é gostosa, ela gozando no pau dele. Linguagem direta e coloquial.",
    },
    poses: ["astride_lying", "lap_embrace"],
  },
  {
    id: "cavalgando_de_costas",
    group: "posicao",
    label: "Cavalgando de costas",
    text: {
      leve: "Ela se senta de costas para ele, que a abraça pela cintura e beija seus ombros; o resto é insinuado, com elipse.",
      media: "Ela por cima dele, de costas para ele, cavalgando devagar enquanto ele a segura pela cintura; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela de costas para ele, sentando e rebolando, a bunda indo e voltando, ele puxando os quadris dela para baixo e depois para cima, os dois se encaixando no ritmo, ela se tocando também. Linguagem direta e coloquial.",
    },
    poses: ["kneeling_behind", "seated_back_to_chest"],
  },
  {
    id: "de_lado",
    group: "posicao",
    label: "De lado (conchinha)",
    text: {
      leve: "Os dois deitados de lado, colados em conchinha, entre beijos no pescoço e carícias lentas; o resto é insinuado, com elipse.",
      media: "Os dois de lado, em conchinha, ele atrás dela, os movimentos lentos e profundos, as mãos explorando o corpo; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os dois de lado, em conchinha, ele atrás dela com a perna dela levantada, entrando fundo e devagar, a mão dele nos peitos e depois entre as pernas dela, a boca no pescoço, ela gemendo baixinho. Linguagem direta e coloquial.",
    },
    poses: ["spooning", "face_to_face", "legs_entwined"],
  },
  {
    id: "em_pe",
    group: "posicao",
    label: "Em pé",
    text: {
      leve: "Os dois em pé, colados contra a parede, beijando-se com pressa e urgência; o resto é insinuado, com elipse.",
      media: "Os dois em pé, ela contra a parede e ele pressionando o corpo dela, o desejo sem espera; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ele a prensa contra a parede, levanta a perna dela na cintura e a fode em pé, a urgência de quem não aguenta esperar, ela se agarrando nele, a respiração acelerada, as bocas coladas. Linguagem direta e coloquial.",
    },
    poses: ["standing_embrace", "window_from_behind"],
  },
  {
    id: "sentada_no_colo",
    group: "posicao",
    label: "Sentada no colo",
    text: {
      leve: "Ela se senta no colo dele, de frente, os braços no pescoço, as testas coladas; o resto é insinuado, com elipse.",
      media: "Ela sentada no colo dele, de frente, os dois abraçados, num ritmo lento e íntimo; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela sentada no colo dele, de frente, quicando devagar e depois mais rápido, os peitos na boca dele, as mãos dele na bunda dela, os olhos nos olhos, os dois se beijando entre um suspiro e outro. Linguagem direta e coloquial.",
    },
    poses: ["lap_embrace", "chair_straddle"],
  },
  {
    id: "lotus",
    group: "posicao",
    label: "Lótus (sentados, abraçados)",
    text: {
      leve: "Sentados frente a frente, abraçados, as testas coladas, respirando juntos; o resto é insinuado, com elipse.",
      media: "Os dois sentados frente a frente, pernas entrelaçadas, abraçados, num ritmo lento e profundo, quase sem separar os rostos; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os dois sentados frente a frente, ela no colo dele com as pernas em volta da cintura, abraçados, movimentos lentos e profundos, a boca de um na do outro, a respiração misturada, sentindo tudo. Linguagem direta e coloquial.",
    },
    poses: ["kneeling_facing", "lap_embrace"],
  },
  {
    id: "beira_da_cama",
    group: "posicao",
    label: "Na beira da cama",
    text: {
      leve: "Ela na beira da cama e ele em pé, entre beijos e mãos pelo corpo; o resto é insinuado, com elipse.",
      media: "Ela deitada na beira da cama, as pernas nos ombros dele, que está em pé, num ritmo firme; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela deitada na beira da cama com as pernas nos ombros dele, que a come em pé, firme e fundo, segurando as coxas dela, ela agarrando o lençol e pedindo para ele não parar. Linguagem direta e coloquial.",
    },
    poses: ["bed_edge_kiss", "leaning_over"],
  },
  {
    id: "pernas_nos_ombros",
    group: "posicao",
    label: "Pernas nos ombros",
    text: {
      leve: "Ele a deita e leva as pernas dela aos ombros, entre beijos e olhares; o resto é insinuado, com elipse.",
      media: "Ela de barriga para cima, as pernas nos ombros dele, o encaixe mais fundo; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela de costas, as pernas nos ombros dele, que a come bem fundo, ela sentindo cada centímetro e implorando para ele ir mais forte, os dois suados, ela quase gozando. Linguagem direta e coloquial.",
    },
    poses: ["leaning_over", "on_top_kiss"],
  },
  {
    id: "de_brucos",
    group: "posicao",
    label: "De bruços",
    text: {
      leve: "Ela deitada de bruços e ele por cima das costas dela, entre beijos na nuca e mãos entrelaçadas; o resto é insinuado, com elipse.",
      media: "Ela deitada de bruços e ele por cima, o peso do corpo dele sobre as costas dela, o ritmo lento e profundo; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ela de bruços na cama, ele deitado por cima das costas dela, a boca no pescoço, a mão entre o lençol e o corpo dela, entrando fundo e devagar, ela gemendo no travesseiro. Linguagem direta e coloquial.",
    },
    poses: ["on_top_kiss", "spooning"],
  },
  {
    id: "sobre_a_mesa",
    group: "posicao",
    label: "Sobre a mesa ou bancada",
    text: {
      leve: "Ele a coloca sentada sobre a mesa (ou bancada), entre beijos e mãos pelo corpo; o resto é insinuado, com elipse.",
      media: "Ela sentada na beirada da mesa (ou bancada), as pernas em volta dele, que está em pé; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Ele a coloca sentada sobre a mesa, abre as pernas dela e a fode ali, em pé, a urgência de quem derruba tudo, ela se segurando nos ombros dele, as bocas coladas, a mesa rangendo. Linguagem direta e coloquial.",
    },
    poses: ["leaning_over", "standing_embrace"],
  },
  {
    id: "no_chuveiro",
    group: "posicao",
    label: "No chuveiro",
    text: {
      leve: "Os dois sob a água quente do chuveiro, entre beijos, ensaboados e abraçados; o resto é insinuado, com elipse.",
      media: "Os dois no chuveiro, a água escorrendo pela pele, ela contra o azulejo e ele colado nela; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os dois no chuveiro, a água quente escorrendo, ele a vira contra o azulejo e a fode ali, as mãos escorregando pelo corpo molhado, ela gemendo com a boca na mão para abafar o som. Linguagem direta e coloquial.",
    },
    poses: ["shower_embrace", "bathtub_embrace"],
  },
];

/**
 * Atos do MÉNAGE (a três): só valem quando a tag `menage` está na geração (normalizeActs/defaultActs com
 * `{ menage: true }`). Ficam FORA de `ACTS`/`ACT_OPTIONS` (o seletor atual e os atos de casal não mudam); o seletor do
 * formulário deve listar `TRIO_ACT_OPTIONS` quando a tag `menage` estiver marcada. Texto sem gênero fixo ("uma das três
 * pessoas"): o roteiro adapta aos nomes e corpos do elenco. TODOS: os três adultos, consentimento explícito e contínuo
 * de cada um, ninguém de fora. O texto explícito nunca vai ao prompt de imagem; as poses (trio_*) são só carícias e
 * corpos entrelaçados.
 */
export const TRIO_ACTS: readonly Act[] = [
  {
    id: "trio_oral",
    group: "oral",
    label: "Sexo oral a três",
    text: {
      leve: "Os três se beijam e as bocas descem pelo corpo de uma das pessoas, que se entrega entre carícias das outras duas; o que vem depois é só insinuado (corte de cena ou elipse), sem descrever o ato.",
      media: "Uma das três pessoas recebe prazer com a boca de uma das outras enquanto a terceira a beija e acaricia; depois trocam de lugar, e cada um é cuidado por turno. Descreva com sensualidade e clareza, vocabulário polido, mostrando que os três estão presentes e combinados.",
      intensa:
        "Uma das três pessoas fica no meio e é chupada por uma das outras enquanto beija a terceira; depois invertem, revezando quem dá e quem recebe, com o prazer crescendo, as mãos no cabelo, o ritmo, todos pedindo mais e se checando com o olhar. Linguagem direta e coloquial.",
    },
    poses: ["trio_entwined", "trio_bed_center"],
  },
  {
    id: "trio_beijos_carinhos",
    group: "posicao",
    label: "Beijos e carícias a três",
    text: {
      leve: "Os três na cama, beijando-se aos pares e depois todos juntos, mãos pelo corpo de cada um; o resto é só insinuado, com elipse.",
      media: "Os três deitados juntos, os beijos passando de boca em boca, as mãos explorando o corpo de cada um, tirando a roupa uns dos outros devagar; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os três nus na cama, as bocas e as mãos por toda parte: um beija o outro enquanto o terceiro lambe e morde o pescoço e as costas, trocam de beijo, de lugar e de toque, sempre perguntando e aprovando o que fazem. Linguagem direta e coloquial.",
    },
    poses: ["trio_kiss_circle", "trio_entwined"],
  },
  {
    id: "trio_revezando",
    group: "posicao",
    label: "Revezando entre os três",
    text: {
      leve: "Os três se revezam em carícias e beijos, cada um com o seu momento de atenção; o que vem depois é só insinuado, com elipse.",
      media: "Os três se revezam: enquanto uma das pessoas faz amor com outra, a terceira beija, acaricia e participa, e então os papéis trocam; ninguém fica de fora. Descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os três se revezam: uma das pessoas transa com outra enquanto a terceira beija, toca e provoca; depois trocam os pares e as posições, sem ninguém de fora, todos gemendo, pedindo mais e dizendo o que querem. Linguagem direta e coloquial.",
    },
    poses: ["trio_bed_center", "trio_entwined", "trio_sofa"],
  },
  {
    id: "trio_por_cima_beijando",
    group: "posicao",
    label: "Uma por cima, beijando a terceira",
    text: {
      leve: "Uma das pessoas se deita e outra sobe sobre ela, enquanto a terceira se junta aos beijos; o resto é só insinuado, com elipse.",
      media: "Uma das pessoas deitada e outra por cima, num ritmo lento, enquanto a terceira se ajoelha ao lado e beija e acaricia as duas; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Uma das pessoas deitada, outra sentando nela no ritmo que quer, enquanto a terceira, de joelhos ao lado, beija uma e depois a outra e se toca ou é tocada, os três gemendo juntos, se olhando. Linguagem direta e coloquial.",
    },
    poses: ["trio_bed_center", "trio_kiss_circle"],
  },
  {
    id: "trio_lado_a_lado",
    group: "posicao",
    label: "Lado a lado, todos juntos",
    text: {
      leve: "Os três deitados lado a lado, pernas e braços entrelaçados, trocando beijos e olhares; o resto é só insinuado, com elipse.",
      media: "Os três lado a lado, as mãos descendo pelos corpos, cada um dando e recebendo carícia ao mesmo tempo, num ritmo lento e cúmplice; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os três lado a lado, uma das pessoas no meio, as outras duas dos lados tocando-a e se beijando por cima dela, mãos entre as pernas, bocas no pescoço e nos seios, a do meio pedindo mais, os três ofegantes. Linguagem direta e coloquial.",
    },
    poses: ["trio_entwined", "trio_sofa"],
  },
  {
    id: "trio_chuveiro",
    group: "posicao",
    label: "No chuveiro, a três",
    text: {
      leve: "Os três sob a água quente do chuveiro, ensaboando-se entre beijos; o resto é só insinuado, com elipse.",
      media: "Os três no chuveiro, a água escorrendo pela pele, as mãos ensaboadas passando de corpo em corpo, os beijos se alternando; descreva com sensualidade e clareza, vocabulário polido.",
      intensa:
        "Os três no chuveiro, a água quente escorrendo, uma das pessoas contra o azulejo, as outras duas ajoelhadas e coladas nela, trocando de lugar, as mãos escorregando pelos corpos molhados, o prazer abafado pelo barulho da água. Linguagem direta e coloquial.",
    },
    poses: ["trio_shower", "trio_standing"],
  },
];

const BY_ID = new Map([...ACTS, ...TRIO_ACTS].map((a) => [a.id, a]));
const TRIO_IDS = new Set(TRIO_ACTS.map((a) => a.id));

/** O ato só existe no ménage (tag `menage`). */
export const isTrioAct = (id: string | null | undefined): boolean => TRIO_IDS.has(String(id ?? "").trim());

/** Teto de atos por história (cena íntima com mais que isso fica corrida demais). */
export const MAX_ACTS = 6;
/** Quantos atos o padrão sorteia quando a pessoa não escolhe. */
export const DEFAULT_ACTS_COUNT = 4;

export const isActId = (value: unknown): value is string => typeof value === "string" && BY_ID.has(value.trim());

export function getAct(id: string | null | undefined): Act | undefined {
  return BY_ID.get(String(id ?? "").trim());
}

/** Opções para o formulário (módulo importável por componente cliente): id, rótulo em pt-BR e grupo. */
export type ActOption = { id: string; label: string; group: ActGroup };
export const ACT_OPTIONS: readonly ActOption[] = ACTS.map((a) => ({ id: a.id, label: a.label, group: a.group }));
/** Atos do ménage para o formulário (listar só com a tag `menage` marcada). */
export const TRIO_ACT_OPTIONS: readonly ActOption[] = TRIO_ACTS.map((a) => ({ id: a.id, label: a.label, group: a.group }));

const ORAL_IDS = ACTS.filter((a) => a.group === "oral").map((a) => a.id);

/**
 * Padrão (a pessoa não escolheu): DEFAULT_ACTS_COUNT itens do catálogo, SEMPRE começando por sexo oral (o 1º é um
 * item oral; os outros 3 saem sorteados do resto do catálogo, sem repetir). `rand` devolve um número em [0, 1)
 * (padrão: Math.random; injete um para testar).
 */
export function defaultActs(rand: () => number = Math.random, opts: { menage?: boolean } = {}): string[] {
  const pick = <T>(list: readonly T[]): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))];
  // Ménage: só atos a três (o 1º é o sexo oral a três), sem repetir.
  const first = opts.menage ? "trio_oral" : pick(ORAL_IDS);
  const rest = (opts.menage ? TRIO_ACTS : ACTS).map((a) => a.id).filter((id) => id !== first);
  const out = [first];
  while (out.length < DEFAULT_ACTS_COUNT && rest.length) {
    const next = pick(rest);
    rest.splice(rest.indexOf(next), 1);
    out.push(next);
  }
  return out;
}

/**
 * Valida a lista de atos escolhida (FormData, JSON antigo, qualquer coisa): só ids do catálogo, sem repetir, na
 * ordem recebida, no máximo MAX_ACTS. Nunca devolve lista vazia: sem nenhum id válido, vale o padrão (defaultActs).
 */
export function normalizeActs(input: unknown, rand: () => number = Math.random, opts: { menage?: boolean } = {}): string[] {
  const list = Array.isArray(input) ? input : typeof input === "string" ? [input] : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    const id = typeof raw === "string" ? raw.trim() : "";
    if (!BY_ID.has(id) || seen.has(id)) continue;
    // Atos a três só valem no ménage (com a tag).
    if (TRIO_IDS.has(id) && !opts.menage) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= MAX_ACTS) break;
  }
  return out.length ? out : defaultActs(rand, opts);
}

// --- Atos por parte do texto -------------------------------------------------------------------

/** Onde a cena íntima fica no texto (fração de início e fim): a intensa tem estrutura própria; leve e média, a metade final. */
export function sceneRegion(intensity: ActIntensity): { from: number; to: number } {
  if (intensity === "intensa") return { from: INTENSA_ARC.opening, to: INTENSA_ARC.opening + INTENSA_ARC.scene };
  return { from: 0.4, to: 0.9 };
}

/**
 * Atos da parte `number` de `total` do texto. Os atos dividem a cena em fatias iguais, em ordem, e cada um cai na
 * parte que contém o MEIO da sua fatia (cada ato aparece em uma parte só). Texto de uma parte só: todos.
 * `before`/`after`: os atos das partes anteriores/seguintes (a escrita não repete nem antecipa).
 */
export function actsForPart(acts: readonly string[], number: number, total: number, intensity: ActIntensity): { before: string[]; current: string[]; after: string[] } {
  if (!acts.length) return { before: [], current: [], after: [] };
  if (total <= 1) return { before: [], current: [...acts], after: [] };
  const { from, to } = sceneRegion(intensity);
  const before: string[] = [];
  const current: string[] = [];
  const after: string[] = [];
  acts.forEach((id, i) => {
    const mid = from + ((to - from) * (i + 0.5)) / acts.length;
    const part = Math.min(total, Math.max(1, Math.floor(mid * total) + 1));
    (part < number ? before : part > number ? after : current).push(id);
  });
  return { before, current, after };
}

// --- Poses das imagens ---------------------------------------------------------------------------

/** Poses (ids de lib/ai/poses.ts) coerentes com um ato; vazio se o ato não existe. */
export function posesForAct(id: string | null | undefined): readonly string[] {
  return getAct(id)?.poses ?? [];
}

/**
 * Ato ilustrado pela imagem `k` de `count` quando a IA não disse qual: a posição da imagem na cena (como
 * sceneSlot, em lib/ai/intimate.ts: 1 imagem = começo da cena; 2 = ⅓ e ⅔) escolhe o ato na mesma fração da lista.
 */
export function actForImage(acts: readonly string[], k: number, count: number): string | undefined {
  if (!acts.length) return undefined;
  const fraction = count <= 1 ? 0 : (k + 1) / (count + 1);
  return acts[Math.min(acts.length - 1, Math.floor(fraction * acts.length))];
}

/**
 * Poses preferidas de cada uma das `count` imagens da cena principal: as do ato que a IA indicou (`hinted[k]`, se for
 * um dos atos da história) ou, sem indicação, as do ato na posição da imagem. Sem atos: listas vazias (o
 * comportamento antigo, a IA escolhe a pose).
 */
export function preferredPosesForImages(acts: readonly string[] | undefined, count: number, hinted: readonly unknown[] = []): string[][] {
  const list = acts ?? [];
  return Array.from({ length: count }, (_, k) => {
    const h = typeof hinted[k] === "string" ? hinted[k].trim() : "";
    const id = h && list.includes(h) ? h : actForImage(list, k, count);
    return [...posesForAct(id)];
  });
}

/**
 * Ato de uma imagem a partir da pose dela: o primeiro dos `acts` da história cujas poses incluem `pose`. Serve às
 * imagens que só guardam a pose (modo ouvir, imagens antigas) para achar o ato e, com ele, as imagens de referência.
 */
export function actForPose(acts: readonly string[] | undefined, pose: string | null | undefined): string | undefined {
  const p = typeof pose === "string" ? pose.trim() : "";
  if (!p) return undefined;
  return (acts ?? []).find((id) => posesForAct(id).includes(p));
}

/** Poses de todos os atos, na ordem dos atos e sem repetir (preferência das imagens do modo ouvir). */
export function posesForActs(acts: readonly string[] | undefined): string[] {
  return [...new Set((acts ?? []).flatMap((id) => posesForAct(id)))];
}

// --- Texto para os prompts ------------------------------------------------------------------------

/** Lista numerada dos atos para o prompt do texto, na versão da intensidade. */
export function actsPromptList(ids: readonly string[], intensity: ActIntensity, startAt = 1): string {
  return ids
    .map((id, i) => {
      const act = getAct(id);
      return act ? `${startAt + i}. ${act.label}: ${act.text[intensity]}` : "";
    })
    .filter(Boolean)
    .join("\n");
}

/** Lista curta "id: rótulo" para o prompt de análise da cena (a IA devolve o id do ato que cada imagem mostra). */
export function actsIdList(ids: readonly string[]): string {
  return ids
    .map((id) => {
      const act = getAct(id);
      return act ? `- ${act.id}: ${act.label}` : "";
    })
    .filter(Boolean)
    .join("\n");
}
