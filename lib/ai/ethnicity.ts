// Aparência das personagens NOVAS criadas pela IA: catálogo de etnia/fisionomia e cabelo que o admin escolhe por tags no
// "Gerar com IA" (campo repetido `ethnicities`) e a regra padrão de variedade. Módulo puro (sem `server-only`): o front
// importa o catálogo, a action normaliza e o prompt da bíblia (lib/ai/prompts.ts) injeta os blocos.
//
// Sem relação com acesso, segurança ou estilo de imagem: as `SAFETY_RULES` e o `GOUACHE_STYLE` não mudam. São só traços
// de APARÊNCIA, nunca estereótipos de comportamento, profissão ou papel sexual.

export type EthnicityGroupId = "ethnicity" | "hair";

export type EthnicityOption = {
  /** Identificador estável (é o valor do campo `ethnicities` do formulário). */
  id: string;
  /** Rótulo da tag em pt-BR (etnia no plural; cabelo no singular, concordando com "Cabelo"). */
  label: string;
  /** Descrição curta em português que entra no prompt de texto da bíblia. */
  prompt: string;
};

export type EthnicityGroup = {
  id: EthnicityGroupId;
  /** Título do grupo em pt-BR. */
  label: string;
  options: EthnicityOption[];
};

export const ETHNICITY_GROUPS: EthnicityGroup[] = [
  {
    id: "ethnicity",
    label: "Etnia / fisionomia",
    options: [
      { id: "negra", label: "Negros", prompt: "pessoas negras (pele escura, fisionomia e cabelo naturais de ascendência africana)" },
      { id: "branca", label: "Brancos", prompt: "pessoas brancas (pele clara, de qualquer ascendência europeia)" },
      { id: "parda", label: "Pardos / mestiços", prompt: "pessoas pardas ou mestiças (pele morena ou parda, fisionomia miscigenada)" },
      { id: "asiatica", label: "Asiáticos (leste/sudeste)", prompt: "pessoas asiáticas do leste ou do sudeste da Ásia (japonesa, coreana, chinesa, vietnamita, filipina etc.)" },
      { id: "sul-asiatica", label: "Sul-asiáticos", prompt: "pessoas sul-asiáticas (indiana, paquistanesa, bengali, cingalesa etc.)" },
      { id: "latina", label: "Latinos", prompt: "pessoas latinas (América Latina, de pele morena, oliva ou trigueira, fisionomia latino-americana)" },
      { id: "arabe", label: "Árabes / Oriente Médio", prompt: "pessoas árabes ou do Oriente Médio (libanesa, egípcia, marroquina, persa, turca etc.)" },
      { id: "indigena", label: "Indígenas", prompt: "pessoas indígenas (fisionomia e tom de pele de povos originários das Américas)" },
      { id: "mediterranea", label: "Europeus mediterrâneos", prompt: "pessoas europeias mediterrâneas (italiana, grega, espanhola, portuguesa, do sul da França; pele oliva ou clara, cabelo geralmente escuro)" },
      { id: "nordica", label: "Europeus nórdicos", prompt: "pessoas europeias nórdicas (sueca, norueguesa, dinamarquesa, finlandesa, islandesa; pele muito clara, cabelo geralmente claro)" },
      { id: "anglo-americana", label: "Anglo-americanos", prompt: "pessoas anglo-americanas (dos Estados Unidos, do Canadá, do Reino Unido, da Irlanda ou da Austrália, de ascendência anglo-saxã ou celta)" },
    ],
  },
  {
    id: "hair",
    label: "Cabelo",
    options: [
      { id: "loiro", label: "Loiro", prompt: "cabelo loiro" },
      { id: "ruivo", label: "Ruivo", prompt: "cabelo ruivo" },
      { id: "castanho", label: "Castanho", prompt: "cabelo castanho" },
      { id: "preto", label: "Preto", prompt: "cabelo preto" },
      { id: "cacheado", label: "Cacheado / crespo", prompt: "cabelo cacheado ou crespo" },
      { id: "grisalho", label: "Grisalho", prompt: "cabelo grisalho ou com fios brancos" },
    ],
  },
];

/** Todos os ids do catálogo (etnia e cabelo). */
export const ETHNICITY_IDS: ReadonlySet<string> = new Set(ETHNICITY_GROUPS.flatMap((g) => g.options.map((o) => o.id)));

/** Remove duplicados e ids desconhecidos (em silêncio) e devolve na ordem do catálogo. */
export function normalizeEthnicities(ids: readonly string[] | null | undefined): string[] {
  const wanted = new Set((ids ?? []).map((id) => String(id).trim()));
  return ETHNICITY_GROUPS.flatMap((g) => g.options.filter((o) => wanted.has(o.id)).map((o) => o.id));
}

/**
 * O que a action grava em `settings.ethnicities`: os ids normalizados, ou `[]` quando o admin escolheu personagens do
 * elenco existente (as etnias não valem nem são gravadas: o elenco mantém a aparência que já tem).
 */
export function ethnicitiesForJob(ids: readonly string[] | null | undefined, castIds: readonly string[] | null | undefined): string[] {
  return castIds?.length ? [] : normalizeEthnicities(ids);
}

function listOf(group: EthnicityGroupId, ids: readonly string[]): string[] {
  const g = ETHNICITY_GROUPS.find((x) => x.id === group)!;
  return g.options.filter((o) => ids.includes(o.id)).map((o) => o.prompt);
}

/**
 * Bloco da bíblia com as características escolhidas pelo editor para as personagens NOVAS. Vazio sem ids válidos.
 */
export function ethnicityBlock(ids: readonly string[] | null | undefined): string {
  const valid = normalizeEthnicities(ids);
  if (!valid.length) return "";
  const eth = listOf("ethnicity", valid);
  const hair = listOf("hair", valid);
  const lines = [
    "Aparência das personagens NOVAS (escolhida pelo editor; obrigatória):",
    eth.length === 1
      ? `- Etnia/fisionomia: todas as personagens novas são ${eth[0]}.`
      : eth.length > 1
        ? `- Etnia/fisionomia: distribua entre as personagens novas estas opções, sem que todas tenham a mesma e usando cada opção ao menos uma vez quando houver personagens suficientes: ${eth.join("; ")}.`
        : "",
    hair.length === 1
      ? `- Cabelo: todas as personagens novas têm ${hair[0]}.`
      : hair.length > 1
        ? `- Cabelo: distribua entre as personagens novas, sem que todas tenham o mesmo: ${hair.join("; ")}.`
        : "",
    `- Registre isso no campo "visual" de cada personagem nova (tom de pele/etnia e cabelo explícitos), e deixe nome, origem e idade coerentes com a aparência e com a cidade do cenário.`,
    "- São só traços de aparência: nunca use estereótipos de comportamento, profissão, classe social ou papel sexual ligados à etnia ou ao cabelo; a personalidade, o desejo e o papel de cada personagem seguem a história, não a aparência.",
    "- Vale só para as personagens novas: as do elenco existente mantêm a aparência que já têm.",
  ];
  return lines.filter(Boolean).join("\n");
}

/**
 * Regra padrão de variedade de aparência das personagens NOVAS (vale mesmo sem tags de etnia/cabelo). Complementa
 * `ethnicityBlock`: quando o editor escolheu, a escolha prevalece; senão, a IA varia por conta própria.
 */
export function appearanceVarietyBlock(): string {
  return `Variedade de aparência (personagens NOVAS; não se aplica às do elenco existente, que mantêm a aparência):
- Varie etnia/fisionomia, tom de pele, cor, textura, comprimento e penteado do cabelo, idade (dentro da faixa pedida) e porte entre as personagens da história e em relação ao que a IA costuma repetir. Nada de todas as mulheres brancas, de rosto parecido ou de cabelo sempre preso (coque, rabo de cavalo, trança): alterne solto, curto, ondulado, cacheado, crespo, raspado, trançado, grisalho, preso só quando a cena pedir.
- Quando fizer sentido com o cenário, a época e a origem da personagem, prefira combinações menos óbvias a um "padrão" único; cada personagem deve ter um rosto e uma silhueta próprios (formato do rosto, nariz, boca, sobrancelhas, marcas).
- No campo "visual" de cada personagem nova, diga EXPLICITAMENTE em inglês: tom de pele/etnia, cor do cabelo, textura (liso, ondulado, cacheado, crespo), comprimento e penteado, cor dos olhos, formato do rosto e porte. Aparência é só aparência: não ligue etnia nem cabelo a estereótipo de comportamento, profissão ou papel sexual.`;
}

/**
 * Frase de imagem (inglês) para avatar e capa: o prompt do avatar/capa deve seguir ao pé da letra o tom de pele, o cabelo e o
 * penteado do campo `visual`, com um rosto individual, sem cair num padrão único. Não mexe no estilo (`GOUACHE_STYLE`) nem nos negativos.
 */
export const APPEARANCE_FIDELITY =
  "Render each person's skin tone, ethnicity, hair color, hair texture, hair length and hairstyle exactly as described (hair worn however the description says: loose, short, curly, braided, shaved; never pulled back or tied up unless described), with a distinct, individual face.";
