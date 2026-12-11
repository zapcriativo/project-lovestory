// Termos de estilo compartilhados pelos prompts de imagem (capa, avatares, cena, modo ouvir, íntimas, "Editar imagem" e
// "Refazer imagens"). Sem imports: `art-direction.ts`, `lib/venice/intimate-prompt.ts` e `lib/venice/cover-prompt.ts` os
// usam (um importa o outro, então ficam aqui).
//
// Decisão de produto (dez/2026): UM ilustrador para todas as imagens das histórias. A assinatura é GOUACHE EDITORIAL:
// pigmento fosco e opaco, lavagens opacas em camadas, pincel seco visível, grão de papel, bordas suaves no cabelo e
// nítidas em olhos e lábios, blocos de cor pintados, luz quente com sombras frias refletidas, cabeça quase realista de
// adultos. Substitui a "pintura digital semi-realista de capa de romance" (testada e trocada); a aquarela transparente
// foi descartada e o digital liso também. O Prazer Guiado NÃO usa isto (continua arte de linha: lib/guided/image.ts).
// O positivo descreve o que queremos; o negativo barra o que não queremos (os endpoints de edição não têm
// negative_prompt: lá o equivalente vai numa frase "Avoid").

/**
 * O BLOCO ÚNICO de estilo: entra igual, logo depois da linha de formato/enquadramento, em capa, avatares, cena
 * principal, modo ouvir, íntimas (geração e edição), "Editar imagem" e "Refazer imagens". A paleta-base da história e o
 * `mood_light` da cena ajustam as cores DENTRO do gouache (paletteSentence avisa que eles valem mais que o padrão
 * quente-neutro daqui). Sem citar o que evitar: modelos de imagem não entendem negação.
 */
export const GOUACHE_STYLE =
  "Gouache illustration, matte opaque pigment, layered opaque washes, visible dry-brush texture, soft chalky edges, subtle cold-press paper grain, softened edges around the hair, crisp edges on eyes and lips, painterly color blocking, warm window or lamp light with cool reflected shadows, harmonious warm-neutral palette, calm reflective mood, high-detail facial planes, semi-realistic adult faces, real skin texture, not plastic. A hand-painted illustration, never a photograph.";

/** Rostos e corpos: adultos de verdade (late 20s a 40s), individuais, assimétricos, de traços finos e expressões sutis. */
export const ADULT_FACES =
  "individual, slightly asymmetrical adult faces with fine, mature features (people in their late twenties to forties), subtle natural expressions, natural hands and anatomy";

/** Olhar das cenas NÃO íntimas e dos avatares: desejo e tensão contidos, nada teatral. */
export const DESIRE_GAZE =
  "Expression: a lingering, direct gaze and the hint of a half-smile, desire and tension held back, subtle and natural.";

/**
 * Expressão das cenas ÍNTIMAS: prazer natural e sutil (nada de riso, sorriso largo, boca muito aberta, grito ou careta:
 * isso saía caricato; os termos proibidos vão só no negativo).
 */
export const PLEASURE_EXPRESSION =
  "Expressions of natural, subtle pleasure: eyes closed or half-closed, lips slightly parted, a faint furrow in the brow, relaxed jaw, head and neck tilted back, breath held; restrained, private and real.";

/**
 * Anatomia das imagens ÍNTIMAS (decisão do PO, dez/2026): corpos adultos naturais e completos (homem e mulher), sem "virilha
 * lisa/apagada", sem censura pintada, sem membros fundidos. A anatomia visível é INCIDENTAL e DISCRETA (quando o ângulo a
 * torna inevitável) e nunca o foco. Frase neutra: nenhuma palavra explícita vai ao prompt de imagem.
 */
export const ANATOMY_NATURAL =
  "Natural, anatomically correct adult bodies; any visible anatomy rendered naturally and discreetly, never the focal point.";

/** Negativo: desenho animado, livro infantil, boneca, anime, render liso, expressão exagerada/caricata e aquarela transparente. */
export const CARTOON_NEGATIVE =
  "cartoon, animated movie style, 3d animation, pixar style, disney style, anime, manga, chibi, children's book illustration, storybook illustration, cute big eyes, childlike face, childlike, round baby face, exaggerated features, caricature, flat cel shading, doll-like, big grin, laughing, wide open mouth, grimace, exaggerated expression, 3d render, glossy smooth digital painting, vector art, translucent watercolor";

/** Frase "Avoid" curta para os endpoints de edição (sem negative_prompt): o equivalente do CARTOON_NEGATIVE. */
export const CARTOON_AVOID =
  "cartoon, anime, caricature, big grin, laughing, wide open mouth, grimace, exaggerated expression, plastic skin, glossy 3d render, watercolor";
