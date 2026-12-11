// Ménage (ménage à trois): estilo `menage` (tag kind = 'style'). Módulo PURO (sem server-only): blocos de prompt e
// regras de elenco da cena íntima com TRÊS adultos. As SAFETY_RULES (lib/ai/prompts.ts) valem inteiras; este bloco só
// acrescenta o que muda com a terceira pessoa. Composição de gêneros livre: vem do elenco e do contexto do editor.

/** Slug da tag de estilo. */
export const MENAGE_TAG = "menage";

/** Quantos adultos a cena íntima tem no ménage. */
export const MENAGE_PEOPLE = 3;

/** A geração é de ménage quando a tag `menage` foi escolhida pelo editor (ou gravada na história). */
export function isMenage(settings: { tagSlugs?: readonly string[] | null } | null | undefined): boolean {
  return Boolean(settings?.tagSlugs?.includes(MENAGE_TAG));
}

/**
 * Bloco da bíblia (elenco e dinâmica): três adultos na cena íntima. Se o elenco existente tem menos de três
 * personagens, a IA cria as que faltam (a menos que seja regeneração de texto, que nunca cria personagem).
 */
export function menageBibleBlock(opts: { existingCount: number; noNewCharacters?: boolean }): string {
  const missing = Math.max(0, MENAGE_PEOPLE - opts.existingCount);
  const cast = opts.noNewCharacters
    ? `O elenco existente já define quem são os três: escolha TRÊS dessas personagens para a cena íntima (a IA não cria personagem nova nesta geração).`
    : missing > 0
      ? `O elenco tem ${opts.existingCount} personagem(ns) existente(s): crie ${missing} nova(s) para completar os TRÊS adultos da cena (nome, idade 21 ou mais, descrição e visual como as demais).`
      : `Escolha TRÊS adultos do elenco para a cena íntima; os demais, se houver, ficam fora da cena.`;
  return `
Estilo ménage (ménage à trois) — a cena íntima envolve TRÊS adultos ao mesmo tempo (idade 21 ou mais, todos com nome, desejo e voz própria). ${cast} A composição de gêneros é livre: vem do elenco e do contexto do editor.
- Consentimento explícito, entusiasmado e CONTÍNUO de TODOS os três, mostrado no texto (combinam antes, perguntam, aprovam, podem parar a qualquer momento). Ninguém fica de fora da cena nem é usado como instrumento dos outros dois.
- Sem coerção, sem pressão de grupo, sem abuso de poder (chefe e subordinada, por exemplo, não decidem pelo outro), sem ninguém embriagado ao ponto de não consentir.
- Dinâmica emocional coerente: o ciúme, se aparecer, é resolvido com conversa e com a combinação prévia, nunca com humilhação ou traição; a terceira pessoa não é "objeto" nem "prêmio".
- A "cena íntima" da história é de ménage; ao listar as "tags", inclua "${MENAGE_TAG}".
`;
}

/** Bloco da escrita de cada parte com cena íntima: como conduzir três pessoas. */
export function menagePartBlock(): string {
  return `Ménage: a cena íntima tem TRÊS adultos presentes e participando. Mostre os três em cena (nomes, falas, olhares), alternando o foco para ninguém ficar parado ou esquecido; o consentimento de cada um é claro e contínuo (um olhar, uma pergunta, um "quer?", um "continua"). Sem coerção, sem pressão de grupo, sem abuso de poder. Os atos escritos para o casal valem como referência: adapte-os para incluir a terceira pessoa (revezando pares, ou os três ao mesmo tempo).`;
}
