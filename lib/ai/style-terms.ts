// Termos de estilo compartilhados pelos prompts de imagem (capa, avatares, cena, modo ouvir e íntimas). Sem imports:
// tanto `art-direction.ts` quanto `lib/venice/intimate-prompt.ts` os usam (um importa o outro, então ficam aqui).
//
// Decisão de produto (dez/2026): ilustração PINTADA semi-realista, de gente adulta (capa de romance maduro / concept art
// cinematográfica), e nunca desenho animado, livro infantil nem foto. O positivo descreve o que queremos; o negativo
// barra o que não queremos (os endpoints de edição não têm negative_prompt: lá o equivalente vai numa frase "Avoid").

/** Positivo: o look (sem citar o que evitar: modelos de imagem não entendem negação). */
export const SEMI_REALISTIC_LOOK =
  "Semi-realistic digital painting in the style of a mature romance book-cover illustration and cinematic concept art: realistic adult proportions and facial anatomy, natural expressions, visible painterly brushwork, dramatic cinematic lighting, rich detailed rendering";

/** Rostos e corpos: adultos de verdade (25 a 40 anos), individuais e naturais. */
export const ADULT_FACES =
  "individual, slightly asymmetrical adult faces with mature features (people in their late twenties to forties), natural expressions, natural hands and anatomy";

/** Negativo: aspecto de desenho animado, livro infantil, boneca, anime e render liso. */
export const CARTOON_NEGATIVE =
  "cartoon, animated movie style, 3d animation, pixar style, disney style, anime, manga, chibi, children's book illustration, storybook illustration, cute big eyes, childlike face, round baby face, exaggerated features, caricature, flat cel shading, doll-like";

/** Frase "Avoid" curta para os endpoints de edição (sem negative_prompt). */
export const CARTOON_AVOID = "cartoon, 3d animation, anime, children's book style, cute big eyes, caricature, doll-like faces";
