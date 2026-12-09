// Modo Ouvir: imagens que passam sincronizadas com a narração (~1 por minuto) e o tempo de cada parágrafo.
// Regras puras, testáveis (quantas imagens faltam, onde entram, tempo por parágrafo e o contrato do leitor).
//
// Vocabulário:
//  - `paragraph` de uma imagem = o parágrafo que ela ilustra (numeração de storyParagraphs); no modo ouvir ela
//    aparece quando a narração chega nele (`paragraphSeconds[paragraph]`). Para as imagens que já estão no
//    texto ({{asset:id}} depois do parágrafo p) é o próprio p.
//  - `story_contents.listen_plan` guarda o tempo por parágrafo e as imagens só do modo ouvir (asset_kind
//    'listen_image'); as imagens `image`/`intimate_image` continuam onde estão, no texto.

import { assetPositions, storyParagraphs, WORDS_PER_MINUTE } from "@/lib/story-text";
import type { TtsRequest } from "@/lib/ai/narration";
import type { Intensity } from "@/lib/ai/prompts";
import { pickPose } from "@/lib/ai/poses";
import { cleanLookField } from "@/lib/ai/scene-look";
import { cleanMoodLight } from "@/lib/ai/art-direction";

/** Mínimo de imagens de uma história no modo ouvir (narração curta ainda ganha 3). */
export const LISTEN_MIN_IMAGES = 3;

/** Imagem só do modo ouvir, como gravada em story_contents.listen_plan.images. */
export type ListenPlanImage = { assetId: string; paragraph: number; intimate: boolean; /** Posição do casal (lib/ai/poses.ts), só nas íntimas geradas desde dez/2026. */ pose?: string };

/** story_contents.listen_plan. */
export type ListenPlan = {
  /** Segundo de início de cada parágrafo (numeração de storyParagraphs); null = sem narração/sem tempo. */
  paragraphSeconds: number[] | null;
  /** true = proporcional ao tamanho do texto (narração gravada antes dos tempos); false = medido na montagem. */
  estimated: boolean;
  images: ListenPlanImage[];
};

const round2 = (n: number) => Math.round(n * 100) / 100;

// --- Quantas imagens ---------------------------------------------------------------------------

/** Minutos da narração: a duração gravada, ou (sem narração ainda) o tamanho do texto a ~150 palavras/min. */
export function narrationMinutes(o: { narrationSeconds?: number | null; words: number }): number {
  return o.narrationSeconds && o.narrationSeconds > 0 ? o.narrationSeconds / 60 : Math.max(0, o.words) / WORDS_PER_MINUTE;
}

/** Imagens que a história deve ter no modo ouvir: ~1 por minuto, mínimo 3. */
export function listenImageTarget(minutes: number): number {
  return Math.max(LISTEN_MIN_IMAGES, Math.round(Math.max(0, minutes)));
}

/**
 * Imagens novas a gerar: meta menos as que a história JÁ TEM no modo ouvir (as do texto — `image` de cena e
 * `intimate_image` — e as `listen_image` do listen_plan; ver listenInventory); nunca negativo.
 */
export function listenImagesNeeded(minutes: number, existing: number): number {
  return Math.max(0, listenImageTarget(minutes) - Math.max(0, existing));
}

/**
 * Imagens que a história já tem no modo ouvir, no parágrafo de cada uma (numeração de storyParagraphs):
 *  - `inText`: as do texto (marcador {{asset:id}} de um asset `image` ou `intimate_image`), no parágrafo antes do marcador;
 *  - `listen`: as `listen_image` do listen_plan cujo asset ainda existe.
 * `positions` = todas, em ordem. É o mesmo número que o leitor mostra no modo ouvir (buildListenReading) e o que a
 * meta (~1 por minuto) desconta. Antes de dez/2026 a contagem ignorava as `listen_image` (o painel dizia "tem 3"
 * depois de a geração salvar 4 extras).
 */
export function listenInventory(o: { body: string; assets: readonly { id: string; kind: string }[]; listenPlan: unknown }): {
  inText: number[];
  listen: number[];
  positions: number[];
  /** Das do texto, quantas são íntimas (`intimate_image`). */
  intimateInText: number;
} {
  const paragraphs = storyParagraphs(o.body);
  const last = Math.max(0, paragraphs.length - 1);
  const clamp = (p: number) => Math.max(0, Math.min(last, p));
  const kinds = new Map(o.assets.map((a) => [a.id.toLowerCase(), a.kind]));
  const marked = assetPositions(o.body).filter((p) => kinds.get(p.id) === "image" || kinds.get(p.id) === "intimate_image");
  const inText = marked.map((p) => clamp(p.afterParagraph)).sort((a, b) => a - b);
  const listen = (parseListenPlan(o.listenPlan)?.images ?? [])
    .filter((i) => kinds.get(i.assetId.toLowerCase()) === "listen_image")
    .map((i) => clamp(i.paragraph))
    .sort((a, b) => a - b);
  return {
    inText,
    listen,
    positions: [...inText, ...listen].sort((a, b) => a - b),
    intimateInText: marked.filter((p) => kinds.get(p.id) === "intimate_image").length,
  };
}

/**
 * Texto curto (pt-BR) do total de imagens no modo ouvir, igual no painel da história e na página da geração:
 * "7 imagens no modo ouvir (3 da cena e íntimas + 4 extras)".
 */
export function listenTotalsText(o: { inText: number; listen: number }): string {
  const inText = Math.max(0, o.inText);
  const listen = Math.max(0, o.listen);
  const total = inText + listen;
  const head = `${total} ${total === 1 ? "imagem" : "imagens"} no modo ouvir`;
  if (!inText || !listen) return `${head} (${inText ? `${inText} da cena e íntimas` : `${listen} ${listen === 1 ? "extra" : "extras"}`})`;
  return `${head} (${inText} da cena e íntimas + ${listen} ${listen === 1 ? "extra" : "extras"})`;
}

// --- Tempo por parágrafo -----------------------------------------------------------------------

/** Garante tempos que nunca diminuem (um parágrafo não começa antes do anterior). */
function monotonic(values: number[]): number[] {
  let max = 0;
  return values.map((v) => (max = Math.max(max, v)));
}

/**
 * Segundo de início de cada parágrafo na narração montada, a partir dos pedaços do plano (`plan[i].paragraphs`
 * = [primeiro, último]) e de onde cada um começa/termina (`timings[i]`, mesma ordem). O parágrafo começa no
 * 1º pedido que o cobre; dentro de um pedido que cobre vários, o início é proporcional ao tamanho dos
 * parágrafos (`paragraphs`, se dado; senão, igual para todos). Parágrafo que nenhum pedido cobre (título,
 * texto sem narração): interpola entre os vizinhos. Resultado crescente, com `total` posições. null se
 * nenhum pedido diz quais parágrafos cobre.
 */
export function paragraphSecondsFromTimings(
  plan: readonly Pick<TtsRequest, "paragraphs">[],
  timings: readonly { start: number; end: number }[],
  total: number,
  paragraphs?: readonly string[],
): number[] | null {
  if (total <= 0) return null;
  const known: (number | null)[] = Array.from({ length: total }, () => null);
  let any = false;
  let endSeconds = 0;
  plan.forEach((r, i) => {
    const t = timings[i];
    if (!t) return;
    endSeconds = Math.max(endSeconds, t.end);
    if (!r.paragraphs) return;
    const [first, last] = r.paragraphs;
    const lo = Math.max(0, first);
    const hi = Math.min(total - 1, last);
    const weights = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, k) => (paragraphs ? (paragraphs[lo + k]?.length ?? 0) + 1 : 1));
    const sum = weights.reduce((a, b) => a + b, 0) || 1;
    let before = 0;
    for (let p = lo; p <= hi; p++) {
      if (known[p] === null) {
        known[p] = t.start + (before / sum) * (t.end - t.start);
        any = true;
      }
      before += weights[p - lo];
    }
  });
  if (!any) return null;

  // Buracos: interpola entre o parágrafo conhecido anterior e o seguinte (ou o fim da narração).
  const out: number[] = new Array(total).fill(0);
  let prevIndex = -1;
  let prevValue = 0;
  for (let p = 0; p <= total; p++) {
    const value = p === total ? endSeconds : known[p];
    if (value === null) continue;
    if (p - prevIndex > 1) {
      for (let q = prevIndex + 1; q < p && q < total; q++) {
        out[q] = prevIndex === -1 ? 0 : prevValue + ((value - prevValue) * (q - prevIndex)) / (p - prevIndex);
      }
    }
    if (p < total) out[p] = value;
    prevIndex = p;
    prevValue = value;
  }
  return monotonic(out.map(round2));
}

/**
 * Estimativa do início de cada parágrafo numa narração JÁ GRAVADA (sem renarrar): proporção dos caracteres
 * narrados antes do parágrafo × duração total (o mesmo critério de estimateSceneSeconds). null sem texto ou
 * sem duração.
 */
export function estimateParagraphSeconds(paragraphs: readonly string[], narrationSeconds: number): number[] | null {
  if (!paragraphs.length || !(narrationSeconds > 0)) return null;
  const weights = paragraphs.map((p) => p.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let before = 0;
  return weights.map((w) => {
    const at = round2((before / total) * narrationSeconds);
    before += w;
    return at;
  });
}

// --- Momentos (onde entra cada imagem nova) -----------------------------------------------------

export type ListenKind = "scene" | "intimate";

/** Momento devolvido pela IA e já tratado pelo servidor. */
export type ListenMoment = {
  paragraph: number;
  kind: ListenKind;
  /** Descrição visual em inglês. */
  prompt: string;
  /** Era `intimate` e o servidor trocou por `scene` (fora da cena principal, na leve ou antes do fim da amostra). */
  converted?: boolean;
  /** Posição do casal (id de lib/ai/poses.ts) das imagens `intimate`, diferente das outras íntimas da história. */
  pose?: string;
  /** Personagens que aparecem nessa passagem (nomes da bíblia), segundo a IA. Ausente em momentos antigos. */
  characters?: string[];
  /** Roupa de cada uma, em inglês, conforme a passagem (só nas imagens `scene`). Ausente em momentos antigos. */
  outfit?: string;
  /** Lugar exato, hora e luz da passagem, em inglês. Ausente em momentos antigos. */
  place?: string;
  /** Objetos concretos da passagem, em inglês (só nas imagens `scene`). Ausente em momentos antigos. */
  props?: string;
  /** Cor e luz dominante da passagem (`mood_light`, inglês curto, sanitizado): ajusta a paleta da história. Ausente em momentos antigos. */
  mood?: string;
};

export type MainSceneRange = { start: number; end: number };

/** Só a média e a intensa têm imagem íntima; na leve tudo é cena. */
export const listenAllowsIntimate = (intensity: Intensity | string | undefined) => intensity === "media" || intensity === "intensa";

/** Espaçamento mínimo (em parágrafos) entre duas imagens: nunca menos de 2 (ao menos um parágrafo no meio). */
export function listenMinGap(total: number, images: number): number {
  return Math.max(2, Math.min(6, Math.floor(total / Math.max(1, images * 2))));
}

/**
 * Parágrafos-alvo das `count` imagens novas, espalhados pela história: divide o texto em (count + existentes)
 * faixas de mesmo peso (tempo de narração ∝ caracteres), centra uma imagem em cada faixa e tira as faixas mais
 * perto das imagens que já existem. `weights` = tamanho de cada parágrafo (sem pesos: parágrafos iguais).
 */
export function listenSlots(o: { count: number; existing: readonly number[]; total: number; weights?: readonly number[]; avoid?: MainSceneRange | null }): number[] {
  const { count, total } = o;
  if (count <= 0 || total <= 0) return [];
  const weightOf = (i: number) => (o.weights && o.weights.length === total ? Math.max(1, o.weights[i]) : 1);
  // `avoid`: trecho que não recebe imagem nova (cena íntima já ilustrada ato por ato). Sem nada fora dele: vale tudo.
  const outside = Array.from({ length: total }, (_, i) => i).filter((i) => !inRange(i, o.avoid));
  const allowed = outside.length ? outside : Array.from({ length: total }, (_, i) => i);
  const all = allowed.map(weightOf);
  const sum = all.reduce((a, b) => a + b, 0);
  const cumulative: number[] = [];
  all.reduce((acc, w, i) => (cumulative[i] = acc + w), 0);
  const paragraphAt = (fraction: number) => {
    const target = fraction * sum;
    const i = cumulative.findIndex((c) => c >= target);
    return allowed[Math.max(0, Math.min(allowed.length - 1, i === -1 ? allowed.length - 1 : i))];
  };
  const images = count + o.existing.length;
  let slots = Array.from({ length: images }, (_, k) => paragraphAt((k + 0.5) / images));
  for (const e of [...o.existing].sort((a, b) => a - b)) {
    if (slots.length <= count) break;
    let best = 0;
    slots.forEach((s, i) => {
      if (Math.abs(s - e) < Math.abs(slots[best] - e)) best = i;
    });
    slots = slots.filter((_, i) => i !== best);
  }
  return slots.slice(0, count);
}

/** `p` está dentro do trecho (inclusive)? */
const inRange = (p: number, range: MainSceneRange | null | undefined) => Boolean(range) && p >= range!.start && p <= range!.end;

/** Cabe `p` respeitando `gap` de todos os parágrafos em `taken`? */
const fits = (p: number, taken: readonly number[], gap: number) => taken.every((q) => Math.abs(p - q) >= gap);

/**
 * Posições finais, crescentes, longe de `fixed` (imagens que já existem) e entre si pelo menos `gap`
 * parágrafos. Cada desejada anda para a frente (depois para trás) até caber; sem lugar com o espaçamento
 * pedido, relaxa até 1; sem lugar nenhum, a imagem sai (devolve menos). A ordem das desejadas é mantida.
 * `avoid`: trecho onde nenhuma imagem nova pode cair (cena íntima já ilustrada ato por ato).
 */
export function spreadPositions(desired: readonly number[], fixed: readonly number[], total: number, gap: number, avoid?: MainSceneRange | null): number[] {
  const last = total - 1;
  const sorted = [...desired].sort((a, b) => a - b);
  const usable = (p: number, taken: readonly number[], g: number) => !inRange(p, avoid) && fits(p, taken, g);
  for (let g = Math.max(1, gap); g >= 1; g--) {
    const out: number[] = [];
    let ok = true;
    for (const want of sorted) {
      const prev = out[out.length - 1] ?? -Infinity;
      const taken = [...fixed, ...out];
      let at: number | null = null;
      for (let p = Math.max(want, prev + 1); p <= last && at === null; p++) if (usable(p, taken, g)) at = p;
      for (let p = Math.min(want, last); p > prev && at === null; p--) if (usable(p, taken, g)) at = p;
      if (at === null) {
        ok = false;
        continue;
      }
      out.push(at);
    }
    if (ok || g === 1) return out.sort((a, b) => a - b);
  }
  return [];
}

type RawMoment = { paragraph?: unknown; kind?: unknown; prompt?: unknown; pose?: unknown; characters?: unknown; outfit?: unknown; place?: unknown; props?: unknown; mood_light?: unknown };

/**
 * Trata a resposta da IA (momentos das imagens novas) e devolve até `count` momentos crescentes:
 *  - descarta o que não tem parágrafo válido ou descrição; limita ao texto;
 *  - cada momento fica perto da faixa que o servidor reservou (`slots`); fora da janela, o parágrafo volta para
 *    a faixa (a IA recebeu a faixa no pedido, então isso é exceção);
 *  - respeita o espaçamento mínimo entre todas as imagens (as novas e as `existing`);
 *  - `intimate` só vale DENTRO da cena principal (`scene`), depois da amostra grátis e só na média/intensa;
 *    fora disso o servidor converte para `scene` (`converted`).
 *  - cada `intimate` ganha uma `pose` do catálogo: a pedida pela IA se for válida e ainda não usada na história
 *    (`usedPoses`: as da cena principal e as já escolhidas); senão uma que ainda não saiu; esgotado o catálogo,
 *    a menos recente.
 * Faltaram momentos (a IA devolveu menos): completa com a descrição do momento mais próximo, como cena.
 * Nenhum momento válido: lança erro.
 */
export function normalizeListenMoments(
  raw: unknown,
  o: {
    count: number;
    total: number;
    existing: readonly number[];
    intensity: Intensity | string;
    scene: MainSceneRange | null;
    sampleParagraphs: number;
    weights?: readonly number[];
    /** Posições já usadas nas imagens íntimas da história (da mais antiga à mais recente). */
    usedPoses?: readonly string[];
    /** Quantas pessoas há na cena (para escolher posições que combinam); padrão: casal. */
    people?: number;
    /** Poses dos atos escolhidos para a cena (posesForActs, lib/ai/acts.ts): as íntimas as preferem. */
    preferredPoses?: readonly string[];
    /**
     * Cena íntima já ilustrada ato por ato: nenhuma imagem nova cai dentro dela (e, com `scene: null`, nenhuma é
     * íntima — não repete os atos).
     */
    avoid?: MainSceneRange | null;
  },
): ListenMoment[] {
  const list: unknown[] = Array.isArray(raw) ? raw : Array.isArray((raw as { moments?: unknown } | null)?.moments) ? (raw as { moments: unknown[] }).moments : [];
  const given = list
    .map((m) => m as RawMoment)
    .map((m) => ({
      paragraph: Math.round(Number(m?.paragraph)),
      kind: m?.kind === "intimate" ? ("intimate" as const) : ("scene" as const),
      prompt: String(m?.prompt ?? "").replace(/\s+/g, " ").trim().slice(0, 900),
      pose: typeof m?.pose === "string" ? m.pose.trim() : "",
      characters: Array.isArray(m?.characters) ? m.characters.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean).slice(0, 6) : [],
      outfit: cleanLookField(m?.outfit),
      place: cleanLookField(m?.place),
      props: cleanLookField(m?.props),
      mood: cleanMoodLight(m?.mood_light),
    }))
    .filter((m) => Number.isFinite(m.paragraph) && m.prompt)
    .map((m) => ({ ...m, paragraph: Math.max(0, Math.min(o.total - 1, m.paragraph)) }))
    .sort((a, b) => a.paragraph - b.paragraph);
  if (!given.length) throw new Error("A IA não devolveu nenhum momento válido para as imagens do modo ouvir.");

  const count = Math.max(0, o.count);
  const slots = listenSlots({ count, existing: o.existing, total: o.total, weights: o.weights, avoid: o.avoid });
  const window = Math.max(2, Math.floor(o.total / Math.max(1, (count + o.existing.length) * 2)));

  // Escolhe, para cada faixa, o momento da IA mais perto dela (sem repetir).
  const used = new Set<number>();
  const chosen = slots.map((slot) => {
    let best = -1;
    given.forEach((m, i) => {
      if (!used.has(i) && (best === -1 || Math.abs(m.paragraph - slot) < Math.abs(given[best].paragraph - slot))) best = i;
    });
    if (best === -1) return { slot, moment: null as (typeof given)[number] | null };
    used.add(best);
    return { slot, moment: given[best] };
  });

  const desired = chosen.map(({ slot, moment }) => (moment && Math.abs(moment.paragraph - slot) <= window && !inRange(moment.paragraph, o.avoid) ? moment.paragraph : slot));
  const positions = spreadPositions(desired, o.existing, o.total, listenMinGap(o.total, count + o.existing.length), o.avoid);

  const usedPoses = [...(o.usedPoses ?? [])];
  const moments: ListenMoment[] = positions.map((paragraph) => {
    // O momento da IA mais perto desta posição dá a descrição (ele pode ter sido escolhido para outra faixa).
    const source = given.reduce((best, m) => (Math.abs(m.paragraph - paragraph) < Math.abs(best.paragraph - paragraph) ? m : best), given[0]);
    const inScene = Boolean(o.scene) && paragraph >= Math.max(o.scene!.start, o.sampleParagraphs) && paragraph <= o.scene!.end;
    const intimate = source.kind === "intimate" && listenAllowsIntimate(o.intensity) && inScene;
    const converted = source.kind === "intimate" && !intimate;
    const base = {
      paragraph,
      kind: (intimate ? "intimate" : "scene") as ListenKind,
      prompt: source.prompt,
      ...(converted ? { converted: true } : {}),
      ...(source.characters.length ? { characters: source.characters } : {}),
      // Íntima não leva roupa (nudez); convertida em cena, a roupa vem do pipeline ("fully clothed"), não da IA.
      ...(!intimate && !converted && source.outfit ? { outfit: source.outfit } : {}),
      ...(source.place ? { place: source.place } : {}),
      ...(!intimate && source.props ? { props: source.props } : {}),
      // Convertida em cena (vestida): o tom quente e baixo da íntima não serve; fica a paleta da história.
      ...(!converted && source.mood ? { mood: source.mood } : {}),
    };
    if (!intimate) return base;
    // Posições distintas entre todas as imagens íntimas da história: a pose pedida só vale se ainda não saiu.
    const pose = pickPose(source.pose, usedPoses, o.people ?? 2, usedPoses.length * 5 + paragraph, o.preferredPoses ?? []);
    usedPoses.push(pose);
    return { ...base, pose };
  });
  return moments;
}

// --- Contrato do leitor -----------------------------------------------------------------------

/** Imagem do modo ouvir como o leitor recebe. */
export type ListenReaderImage = { url: string; paragraph: number; atSeconds: number | null; intimate: boolean };

/** `getStoryReading(...).listen` (só no modo full). */
export type ListenReading = {
  images: ListenReaderImage[];
  /** Segundo de início de cada parágrafo (numeração de storyParagraphs); null sem narração. */
  paragraphSeconds: number[] | null;
  estimated: boolean;
};

const isSeconds = (v: unknown): v is number[] => Array.isArray(v) && v.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0);

/** Lê story_contents.listen_plan sem confiar na forma (coluna jsonb). */
export function parseListenPlan(raw: unknown): ListenPlan | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const images = (Array.isArray(r.images) ? r.images : []).flatMap((i): ListenPlanImage[] => {
    const x = i as Record<string, unknown> | null;
    return x && typeof x.assetId === "string" && typeof x.paragraph === "number" && Number.isFinite(x.paragraph)
      ? [{ assetId: x.assetId, paragraph: Math.max(0, Math.round(x.paragraph)), intimate: x.intimate === true, ...(typeof x.pose === "string" && x.pose ? { pose: x.pose } : {}) }]
      : [];
  });
  return { paragraphSeconds: isSeconds(r.paragraphSeconds) ? r.paragraphSeconds : null, estimated: r.estimated === true, images };
}

/**
 * Segundo de início de cada parágrafo: o gravado pela narração (`listen_plan.paragraphSeconds`) se bate com o texto
 * atual; senão estimado pela proporção do texto sobre `narrationSeconds`; sem nada disso, null. Compartilhado com
 * o ambiente por trecho (lib/ai/ambient.ts).
 */
export function paragraphTiming(plan: ListenPlan | null, paragraphs: readonly string[], narrationSeconds: number | null): { paragraphSeconds: number[] | null; estimated: boolean } {
  let paragraphSeconds = plan?.paragraphSeconds ?? null;
  let estimated = plan?.estimated ?? false;
  if (!paragraphSeconds || paragraphSeconds.length !== paragraphs.length) {
    paragraphSeconds = narrationSeconds ? estimateParagraphSeconds(paragraphs, narrationSeconds) : null;
    estimated = paragraphSeconds !== null;
  }
  return { paragraphSeconds, estimated };
}

/**
 * Monta `listen` do leitor: as imagens que já estão no texto (`image` e `intimate_image`, posição do marcador
 * {{asset:id}}) e as `listen_image` de listen_plan, ordenadas por parágrafo (empate: as do texto primeiro).
 * `atSeconds` = paragraphSeconds[paragraph]. Sem listen_plan: só as existentes, com tempos estimados se há
 * narração (`narrationSeconds`). Tempos de outro texto (tamanho diferente do número de parágrafos) viram
 * estimativa. null quando não há nenhuma imagem.
 * `assets`: id (minúsculo) → { url, kind } de TODAS as mídias já assinadas.
 */
export function buildListenReading(o: {
  body: string;
  assets: ReadonlyMap<string, { url: string; kind: string }>;
  listenPlan: unknown;
  narrationSeconds: number | null;
}): ListenReading | null {
  const paragraphs = storyParagraphs(o.body);
  const last = Math.max(0, paragraphs.length - 1);
  const clamp = (p: number) => Math.max(0, Math.min(last, p));
  const plan = parseListenPlan(o.listenPlan);

  const inText = assetPositions(o.body).flatMap(({ id, afterParagraph }) => {
    const a = o.assets.get(id);
    return a && (a.kind === "image" || a.kind === "intimate_image")
      ? [{ url: a.url, paragraph: clamp(afterParagraph), intimate: a.kind === "intimate_image", order: 0 }]
      : [];
  });
  const extra = (plan?.images ?? []).flatMap((i) => {
    const a = o.assets.get(i.assetId.toLowerCase());
    return a && a.kind === "listen_image" ? [{ url: a.url, paragraph: clamp(i.paragraph), intimate: i.intimate, order: 1 }] : [];
  });
  const all = [...inText, ...extra].sort((a, b) => a.paragraph - b.paragraph || a.order - b.order);
  if (!all.length) return null;

  const { paragraphSeconds, estimated } = paragraphTiming(plan, paragraphs, o.narrationSeconds);
  return {
    images: all.map(({ url, paragraph, intimate }) => ({ url, paragraph, atSeconds: paragraphSeconds?.[paragraph] ?? null, intimate })),
    paragraphSeconds,
    estimated,
  };
}
