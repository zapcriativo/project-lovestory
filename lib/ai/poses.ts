// Catálogo curado de posições das imagens íntimas (cena principal e modo ouvir). Regras puras, sem dependências
// (importado por intimate.ts, listen.ts e prompts.ts sem ciclo).
//
// Cada imagem de sexo ganha UMA posição do catálogo, escolhida pela IA conforme o contexto do casal e diferente
// das outras da história. Todas respeitam as regras inegociáveis das imagens íntimas (lib/venice/intimate-prompt.ts):
// só adultos, consentimento e afeto, o casal inteiro em quadro, sem close genital, sem penetração em primeiro
// plano, sem fluidos, sem amarras. Por isso as descrições (em inglês, é o idioma do prompt de imagem) falam de
// abraços, beijos, corpos entrelaçados e preliminares — e usam "one partner / the other partner", que serve a
// qualquer casal. Nada aqui pode conter termo que sanitizeIntimateScene removeria (há teste).

export type IntimatePose = {
  /** Identificador estável (vai no JSON da IA e é gravado no momento da cena). */
  id: string;
  /** Descrição visual em inglês, entra no prompt da imagem. */
  description: string;
  /** Quantas pessoas a posição pede: 2 (casal, padrão) ou 3 (ménage, só com a tag `menage`). */
  people: 2 | 3;
};

export const INTIMATE_POSES: readonly IntimatePose[] = [
  { id: "spooning", people: 2, description: "lying on their sides in a spooning embrace, one partner behind the other, chest against back, an arm wrapped around the waist, lips resting on the neck" },
  { id: "face_to_face", people: 2, description: "lying side by side facing each other, foreheads touching, one hand on a cheek, the other on a bare hip, legs lightly entwined" },
  { id: "lap_embrace", people: 2, description: "one partner sitting astride the other's lap on the edge of the bed, facing each other, arms around the necks, foreheads touching, eyes closed" },
  { id: "on_top_kiss", people: 2, description: "one partner lying on top of the other on the sheets, bodies pressed together skin to skin, a long deep kiss, hands in each other's hair" },
  { id: "standing_embrace", people: 2, description: "standing close, bodies pressed in a tight embrace, leaning against a wall, kissing, one hand on the waist and one on the back of the neck" },
  { id: "seated_back_to_chest", people: 2, description: "sitting on the bed, one partner behind the other, back against chest, arms wrapped around the waist, kisses on the shoulder, heads tilted together" },
  { id: "kneeling_facing", people: 2, description: "kneeling on the bed facing each other, bodies close, hands cradling each other's faces, noses touching, a slow kiss" },
  { id: "shower_embrace", people: 2, description: "embraced under a warm shower, water running over bare skin, one partner's back against the tiles, a tender kiss, steam in the air" },
  { id: "kisses_down_the_body", people: 2, description: "one partner reclining on pillows with eyes closed and head thrown back, the other kissing along the collarbone and chest, a hand resting on the waist" },
  { id: "leaning_over", people: 2, description: "one partner lying back on the sheets with the back slightly arched, the other leaning over them, fingers laced beside the pillow, faces inches apart" },
  { id: "sofa_entwined", people: 2, description: "on a sofa, one partner reclining against the cushions, the other lying along their body, legs entwined, a hand tracing the side, foreheads together" },
  { id: "legs_entwined", people: 2, description: "lying side by side with legs entwined, noses touching, hands tracing each other's back, lips almost meeting" },
  { id: "window_from_behind", people: 2, description: "standing at a window in the moonlight, one partner embracing the other from behind, arms around the waist, lips on the neck, the other's head tilted back" },
  { id: "bed_edge_kiss", people: 2, description: "sitting side by side on the edge of the bed, turned toward each other, a long kiss, one hand on the other's thigh, the other's fingers in the hair" },
  { id: "bathtub_embrace", people: 2, description: "in a bathtub, one partner leaning back against the other's chest, wrapped in arms, warm water and soft bubbles, heads together, eyes closed" },
  { id: "rug_by_fire", people: 2, description: "lying together on a soft rug by a fireplace, one partner's head on the other's stomach, a hand caressing the hair, firelight on bare skin" },
  { id: "propped_on_elbow", people: 2, description: "one partner lying on their back, the other beside them propped on an elbow, kissing the neck, a hand resting on the belly, smiles and closed eyes" },
  { id: "kneeling_behind", people: 2, description: "kneeling together on the bed, one partner behind the other, arms wrapped around the waist, lips on the shoulder and neck, bodies pressed close, both faces turned toward each other for a kiss" },
  { id: "astride_lying", people: 2, description: "one partner lying back on the pillows, the other astride their hips with hands resting on the chest, head tilted back, the lying partner's hands on the waist, both smiling and breathing together" },
  { id: "chair_straddle", people: 2, description: "one partner sitting in an armchair, the other seated on their lap sideways, arms around each other, a close and tender kiss, one leg draped over the armrest" },
  // Posições a três (ménage): três adultos em quadro, todos presentes, ninguém de fora, todos afetuosos e consentindo.
  { id: "trio_entwined", people: 3, description: "three adults lying together on rumpled sheets, bodies entwined, one in the middle with a head resting back on a pillow, the other two on either side kissing the neck and shoulders, hands tracing skin, everyone present and smiling" },
  { id: "trio_kiss_circle", people: 3, description: "three adults kneeling close together on the bed in a tight circle, foreheads touching, one kissing another while the third caresses both from behind, arms and hands intertwined, eyes half closed" },
  { id: "trio_sofa", people: 3, description: "three adults on a sofa, one reclining against the cushions, one lying along their body and the third seated at their feet, legs entwined, hands resting on bare skin, warm gazes exchanged between all of them" },
  { id: "trio_standing", people: 3, description: "three adults standing close in a bedroom by a window, bodies pressed together, one embraced from behind while kissing the second, the third's hands on both waists, moonlight on bare shoulders" },
  { id: "trio_shower", people: 3, description: "three adults together under a warm shower, water running over bare skin, one leaning back against the tiles, the other two close on either side, kisses on the neck and shoulders, steam in the air" },
  { id: "trio_bed_center", people: 3, description: "three adults on a large bed, one lying back at the center with eyes closed and head thrown back, a second kissing along the collarbone and a third beside them kissing the shoulder, hands laced together, sheets pulled around them" },
];

const IDS = new Set(INTIMATE_POSES.map((p) => p.id));

export const isPoseId = (value: unknown): value is string => typeof value === "string" && IDS.has(value.trim());

/** Descrição em inglês de uma posição do catálogo; id desconhecido ou vazio: "" (nenhum texto livre entra no prompt por aqui). */
export function poseDescription(id: string | null | undefined): string {
  const key = String(id ?? "").trim();
  return INTIMATE_POSES.find((p) => p.id === key)?.description ?? "";
}

/**
 * Posições que servem a `people` pessoas na cena: 3 ou mais = as de ménage (trio_*); 2, 1 ou sem número = as do
 * casal (padrão; as de trio nunca aparecem fora do ménage).
 */
export function posesFor(people: number | undefined): readonly IntimatePose[] {
  const n = people && people >= 3 ? 3 : 2;
  return INTIMATE_POSES.filter((p) => p.people === n);
}

/** Lista para o prompt da IA: "- id: descrição". */
export function poseCatalogText(people?: number): string {
  return posesFor(people)
    .map((p) => `- ${p.id}: ${p.description}`)
    .join("\n");
}

/**
 * Escolhe a posição de UMA imagem. `requested` é o que a IA pediu (aceito se existir no catálogo, serve ao número
 * de pessoas e ainda não foi usada). `used` = posições já usadas na história, da mais antiga para a mais recente,
 * incluindo as já escolhidas nesta rodada. `preferred` = posições que combinam com o(s) ato(s) escolhido(s) da cena
 * (lib/ai/acts.ts): quando há, a pedida só vale se estiver nelas; senão sai a primeira delas ainda não usada; só
 * depois valem a pedida e o resto do catálogo. Se nada vale, pega do catálogo a primeira que ainda não foi usada,
 * começando num ponto que gira com `seed` (para as imagens não caírem sempre nas mesmas); catálogo esgotado:
 * reaproveita a menos recente.
 */
export function pickPose(requested: unknown, used: readonly string[], people?: number, seed = 0, preferred: readonly string[] = []): string {
  const pool = posesFor(people).map((p) => p.id);
  const wanted = typeof requested === "string" ? requested.trim() : "";
  const prefs = preferred.filter((id) => pool.includes(id));
  const wantedOk = Boolean(wanted) && pool.includes(wanted) && !used.includes(wanted);
  if (wantedOk && (!prefs.length || prefs.includes(wanted))) return wanted;
  const fromPrefs = prefs.find((id) => !used.includes(id));
  if (fromPrefs) return fromPrefs;
  if (wantedOk) return wanted;
  const start = ((seed % pool.length) + pool.length) % pool.length;
  for (let k = 0; k < pool.length; k++) {
    const id = pool[(start + k) % pool.length];
    if (!used.includes(id)) return id;
  }
  // Esgotou: a menos recente (índice da última vez usada mais baixo).
  return pool.reduce((best, id) => (used.lastIndexOf(id) < used.lastIndexOf(best) ? id : best), pool[0]);
}

/**
 * Posições de `count` imagens: cada uma diferente das anteriores e das `used`. `requested` = o que a IA pediu,
 * na ordem das imagens. Devolve `count` ids.
 */
export function choosePoses(o: {
  count: number;
  requested?: readonly unknown[];
  used?: readonly string[];
  people?: number;
  /** Poses que combinam com o ato de cada imagem (preferredPosesForImages, lib/ai/acts.ts); vazio = sem preferência. */
  preferred?: readonly (readonly string[])[];
}): string[] {
  const used = [...(o.used ?? [])];
  const out: string[] = [];
  for (let k = 0; k < o.count; k++) {
    const id = pickPose(o.requested?.[k], used, o.people, used.length + k * 5, o.preferred?.[k] ?? []);
    out.push(id);
    used.push(id);
  }
  return out;
}
