// Aparência da passagem ilustrada: quem aparece, a roupa e o lugar/hora/luz DAQUELE trecho do texto. Regras puras.
//
// Causa do descompasso entre imagem e texto (ex.: a cena saía da casa noturna e a imagem mostrava as personagens de
// bermuda e descalças): a IA escrevia o `image_prompt` sem roupa/lugar/hora da passagem e o `visual` da personagem
// (da bíblia) levava roupa fixa. Agora a IA devolve, junto de cada imagem, `image_cast`/`characters` (quem está lá),
// `outfit` e `place` (da passagem); o servidor confere o elenco (e, se a IA não disse, procura os nomes no trecho),
// limpa os textos pelo mesmo sanitizador das imagens e os passa a sceneImagePrompt (prompts.ts).

import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";
import { cleanMoodLight } from "@/lib/ai/art-direction";

export type SceneLook = {
  /** Nomes (como na bíblia) das personagens que aparecem; vazio = não deu para saber (todas). */
  present: string[];
  outfit: string;
  place: string;
  /** Objetos concretos da passagem (caderno, faiança, vapor nos canos…), em inglês; vazio = não disse. */
  props: string;
  /** Cor e luz dominante DAQUELE momento (`mood_light`, inglês, até ~120 caracteres); vazio = usa a paleta da história. */
  mood: string;
};

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const LOOK_FIELD_MAX = 400;

/** Texto livre da IA (roupa/lugar): uma linha, sem excesso, sem termos que as imagens não aceitam. */
export function cleanLookField(value: unknown, max = LOOK_FIELD_MAX): string {
  if (typeof value !== "string") return "";
  const text = sanitizeIntimateScene(value.replace(/\s+/g, " ").trim()).replace(/[\s.;,]+$/, "");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
}

/** Nomes citados no trecho (primeiro nome ou nome completo, como palavra inteira); na ordem do elenco. */
export function namesInPassage(passage: string, cast: readonly { name: string }[], narrator?: string): string[] {
  const text = ` ${fold(passage)} `;
  return cast
    .filter((c) => {
      // 1ª pessoa: a narradora ("eu") está na passagem mesmo sem o nome dela no trecho.
      if (narrator && fold(c.name) === fold(narrator)) return true;
      const full = fold(c.name);
      const first = full.split(/\s+/)[0];
      return [full, first].some((n) => n.length > 1 && new RegExp(`[^\\p{L}]${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[^\\p{L}]`, "u").test(text));
    })
    .map((c) => c.name);
}

/**
 * Quem aparece na imagem, na ordem do elenco: os nomes que a IA indicou (só os que existem no elenco; nome completo
 * ou primeiro nome, se não for ambíguo); sem nenhum válido, os nomes citados no trecho (`passage`); sem nenhum,
 * lista vazia (= todas, como antes).
 */
export function resolvePresent(raw: unknown, cast: readonly { name: string }[], passage = "", narrator?: string): string[] {
  const list = Array.isArray(raw) ? raw.filter((n): n is string => typeof n === "string") : [];
  const keys = list.map(fold).filter(Boolean);
  const matches = (c: { name: string }) => {
    const full = fold(c.name);
    const first = full.split(/\s+/)[0];
    return keys.some((k) => k === full || (k === first && cast.filter((o) => fold(o.name).split(/\s+/)[0] === first).length === 1));
  };
  const isNarrator = (c: { name: string }) => Boolean(narrator) && fold(c.name) === fold(narrator!);
  // 1ª pessoa: a narradora sempre conta como presente (o "eu" do trecho), mesmo que a IA não a liste.
  const listed = cast.filter(matches);
  if (listed.length) return cast.filter((c) => listed.includes(c) || isNarrator(c)).map((c) => c.name);
  const named = passage ? namesInPassage(passage, cast, narrator) : [];
  return named.length ? named : narrator ? cast.filter(isNarrator).map((c) => c.name) : [];
}

/** Monta o SceneLook de uma imagem a partir dos campos da IA e do trecho do texto. */
export function buildSceneLook(
  raw: { characters?: unknown; outfit?: unknown; place?: unknown; props?: unknown; mood_light?: unknown },
  cast: readonly { name: string }[],
  passage = "",
  narrator?: string,
): SceneLook {
  return { present: resolvePresent(raw.characters, cast, passage, narrator), outfit: cleanLookField(raw.outfit), place: cleanLookField(raw.place), props: cleanLookField(raw.props), mood: cleanMoodLight(raw.mood_light) };
}
