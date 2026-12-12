// Vozes da narração POR MODELO de TTS e a escolha automática por personagem.
// Regras puras, sem banco nem API: testáveis. O banco aceita a união das listas
// (public.is_known_voice, migrations 20261208000000 e 20270109000000); o app valida contra o modelo escolhido.
//
// Padrão: xAI TTS v1 (tts-xai-v1, US$ 18,75 por 1M caracteres, MP3/WAV). Para voltar ao MiniMax basta
// VENICE_TTS_MODEL=tts-minimax-speech-02-hd no .env. Modelos fora daqui (Kokoro etc.) narram com uma voz só.
//
// Modelos que o admin pode escolher POR HISTÓRIA (stories.narrator_tts_model; nulo = o do ambiente) e na narradora do
// Prazer Guiado (SELECTABLE_TTS_MODELS): xAI, ElevenLabs Turbo v2.5 (US$ 62,50/1M) e Gemini 3.1 Flash TTS (US$ 187,50/1M);
// MiniMax segue disponível (US$ 125/1M). Os ids de voz NÃO colidem entre famílias (xAI em minúsculas, MiniMax em
// CamelCase, ElevenLabs/Gemini com inicial maiúscula e nomes diferentes), então o id é só o nome da voz e o modelo
// vem do par (modelo, voz). Testado ao vivo na Venice (12/12/2026):
//   ElevenLabs: `language` só aceita código curto ("pt"; "pt-BR" dá 400); só MP3; marcadores do xAI são LIDOS em voz alta.
//   Gemini: `language` "pt-BR" aceito; MP3/Opus/WAV; `[long pause]` vira pausa de ~1,7 s; marcadores do xAI são lidos.
//   Os dois recusam texto sexual (ElevenLabs: HTTP 500; Gemini: HTTP 400 "content policy"): ver MODEL_REFUSES_EXPLICIT.

import { z } from "zod";
import { builtinProfileCode } from "@/lib/ai/languages";

export type VoiceGender = "f" | "m" | "neutral";
export type TtsFamily = "minimax" | "xai" | "elevenlabs" | "gemini";

export type VoiceOption = {
  id: string;
  /** Rótulo em pt-BR para a tela. */
  label: string;
  gender: VoiceGender;
  /** Faixa de idade em que a voz soa natural (para a sugestão automática). */
  ages: readonly [number, number];
  traits: readonly VoiceTrait[];
  /**
   * false = fica fora da escolha automática (o admin ainda pode escolher na mão). Usado para vozes que
   * soaram menos naturais em pt-BR no teste com nomes próprios brasileiros (dez/2026).
   */
  autoCast?: boolean;
};

type VoiceTrait = "warm" | "bold" | "calm" | "authority" | "elegant" | "wise";

export const DEFAULT_TTS_MODEL = "tts-xai-v1";
export const MINIMAX_TTS_MODEL = "tts-minimax-speech-02-hd";
export const ELEVENLABS_TTS_MODEL = "tts-elevenlabs-turbo-v2-5";
export const GEMINI_TTS_MODEL = "tts-gemini-3-1-flash";

// MiniMax Speech-02 HD: 15 vozes descritas pelo próprio fornecedor.
export const MINIMAX_VOICES = [
  { id: "CalmWoman", label: "Mulher calma", gender: "f", ages: [28, 55], traits: ["calm", "elegant"] },
  { id: "CasualGuy", label: "Rapaz descontraído", gender: "m", ages: [18, 36], traits: ["bold", "warm"] },
  { id: "DeepVoiceMan", label: "Homem de voz grave", gender: "m", ages: [32, 60], traits: ["authority", "calm"] },
  { id: "DeterminedMan", label: "Homem determinado", gender: "m", ages: [26, 48], traits: ["authority", "bold"] },
  { id: "ElegantMan", label: "Homem elegante", gender: "m", ages: [30, 58], traits: ["elegant", "wise"] },
  { id: "ExuberantGirl", label: "Moça exuberante", gender: "f", ages: [18, 34], traits: ["bold"] },
  { id: "FriendlyPerson", label: "Voz amigável (neutra)", gender: "neutral", ages: [18, 60], traits: ["warm"] },
  { id: "ImposingManner", label: "Homem imponente", gender: "m", ages: [34, 65], traits: ["authority"] },
  { id: "InspirationalGirl", label: "Moça inspiradora", gender: "f", ages: [24, 40], traits: ["warm", "authority"] },
  { id: "LivelyGirl", label: "Moça animada", gender: "f", ages: [18, 32], traits: ["bold", "warm"] },
  { id: "LovelyGirl", label: "Moça encantadora", gender: "f", ages: [20, 38], traits: ["warm", "elegant"] },
  { id: "PatientMan", label: "Homem paciente", gender: "m", ages: [28, 58], traits: ["calm", "warm"] },
  { id: "SweetGirl", label: "Moça doce", gender: "f", ages: [18, 32], traits: ["warm", "calm"] },
  { id: "WiseWoman", label: "Mulher sábia", gender: "f", ages: [38, 70], traits: ["wise", "calm"] },
  { id: "YoungKnight", label: "Jovem cavaleiro", gender: "m", ages: [18, 32], traits: ["warm", "bold"] },
] as const satisfies readonly VoiceOption[];

// xAI TTS v1: 26 vozes (GET /models?type=tts, dez/2026). O fornecedor não descreve as vozes; gênero e
// rótulo foram definidos pela altura média (F0) de uma amostra curta em pt-BR de cada voz:
// feminina ≥ 195 Hz, masculina ≤ 130 Hz, entre as duas = neutra. Idade/traços são aproximações pelo
// timbre (mais grave → mais madura/firme). Confira ouvindo no admin (pré-ouvir).
//
// Sotaque (dez/2026): toda voz xAI fala qualquer idioma, mas SEM `language` o modelo adivinha o idioma
// pelo texto — e falas curtas de personagem ("Tomás.", "Dona Neide...") saíam com pronúncia inglesa
// ("Thomas", "Dona Neda"). Agora todo pedido vai com language = XAI_TTS_LANGUAGE ("pt-BR"; "pt" sozinho
// não resolve). Mesmo com pt-BR, eve, altair, lumen e sirius erraram nomes na transcrição de teste
// ("Kaj ju ispera", "Caio is better", "Caillou", "Rafael Chagall"): ficam fora do elenco automático.
export const XAI_VOICES = [
  { id: "iris", label: "Iris — feminina, aguda", gender: "f", ages: [18, 36], traits: ["bold", "warm"] },
  { id: "carina", label: "Carina — feminina, aguda", gender: "f", ages: [18, 36], traits: ["warm", "bold"] },
  { id: "ara", label: "Ara — feminina, tom médio", gender: "f", ages: [22, 45], traits: ["warm", "calm"] },
  { id: "celeste", label: "Celeste — feminina, tom médio", gender: "f", ages: [24, 48], traits: ["elegant", "warm"] },
  { id: "eve", label: "Eve — feminina, mais grave", gender: "f", ages: [24, 50], traits: ["bold", "authority"], autoCast: false },
  { id: "luna", label: "Luna — feminina, mais grave", gender: "f", ages: [26, 55], traits: ["calm", "elegant"] },
  { id: "ursa", label: "Ursa — feminina, grave", gender: "f", ages: [32, 65], traits: ["wise", "calm"] },
  { id: "helios", label: "Helios — masculina, muito grave", gender: "m", ages: [35, 70], traits: ["authority", "wise"] },
  { id: "orion", label: "Orion — masculina, grave", gender: "m", ages: [30, 60], traits: ["authority", "calm"] },
  { id: "zenith", label: "Zenith — masculina, grave", gender: "m", ages: [30, 60], traits: ["calm", "elegant"] },
  { id: "rex", label: "Rex — masculina, grave", gender: "m", ages: [28, 55], traits: ["authority", "bold"] },
  { id: "perseus", label: "Perseus — masculina, grave", gender: "m", ages: [28, 55], traits: ["elegant", "authority"] },
  { id: "altair", label: "Altair — masculina, tom médio-grave", gender: "m", ages: [25, 50], traits: ["calm", "warm"], autoCast: false },
  { id: "cosmo", label: "Cosmo — masculina, tom médio", gender: "m", ages: [20, 42], traits: ["bold", "warm"] },
  { id: "lux", label: "Lux — masculina, tom médio", gender: "m", ages: [20, 42], traits: ["warm", "bold"] },
  { id: "kepler", label: "Kepler — masculina, tom médio", gender: "m", ages: [22, 45], traits: ["calm", "warm"] },
  { id: "rigel", label: "Rigel — masculina, tom médio", gender: "m", ages: [22, 45], traits: ["elegant", "calm"] },
  { id: "castor", label: "Castor — masculina, tom médio", gender: "m", ages: [20, 40], traits: ["warm", "bold"] },
  { id: "leo", label: "Leo — masculina, tom médio", gender: "m", ages: [22, 45], traits: ["authority", "warm"] },
  { id: "zagan", label: "Zagan — masculina, tom médio", gender: "m", ages: [20, 40], traits: ["bold"] },
  { id: "sal", label: "Sal — neutra", gender: "neutral", ages: [18, 60], traits: ["calm", "warm"] },
  { id: "sirius", label: "Sirius — neutra", gender: "neutral", ages: [18, 60], traits: ["calm"], autoCast: false },
  { id: "naksh", label: "Naksh — neutra", gender: "neutral", ages: [18, 60], traits: ["warm"] },
  { id: "atlas", label: "Atlas — neutra", gender: "neutral", ages: [18, 60], traits: ["bold"] },
  { id: "helix", label: "Helix — neutra", gender: "neutral", ages: [18, 60], traits: ["elegant"] },
  { id: "lumen", label: "Lumen — neutra", gender: "neutral", ages: [18, 60], traits: ["warm", "calm"], autoCast: false },
] as const satisfies readonly VoiceOption[];

// ElevenLabs Turbo v2.5: 21 vozes (GET /models?type=tts, 12/12/2026). Quem descreve as vozes é o fornecedor só pelo nome;
// gênero = rótulo público das "default voices" da ElevenLabs (conferido pela altura média F0 de uma amostra pt-BR:
// bate em todas, exceto que Charlotte, Eric e Callum têm tom que não separa sozinho; River é neutra no fornecedor).
// Ficam FORA da escolha automática (autoCast: false) até serem testadas com nomes brasileiros em elenco.
// Atenção: a ElevenLabs avisou que as "default voices" expiram em 31/12/2026 (substituídas por "Infinity voices");
// a Venice pode remapear os nomes. Conferir depois dessa data.
const NO_TRAITS: readonly VoiceTrait[] = [];
const OPEN_AGES = [18, 60] as const;
export const ELEVENLABS_VOICES = [
  { id: "Alice", label: "Alice — feminina", gender: "f" },
  { id: "Aria", label: "Aria — feminina", gender: "f" },
  { id: "Bill", label: "Bill — masculina", gender: "m" },
  { id: "Brian", label: "Brian — masculina", gender: "m" },
  { id: "Callum", label: "Callum — masculina", gender: "m" },
  { id: "Charlie", label: "Charlie — masculina", gender: "m" },
  { id: "Charlotte", label: "Charlotte — feminina", gender: "f" },
  { id: "Chris", label: "Chris — masculina", gender: "m" },
  { id: "Daniel", label: "Daniel — masculina", gender: "m" },
  { id: "Eric", label: "Eric — masculina", gender: "m" },
  { id: "George", label: "George — masculina", gender: "m" },
  { id: "Jessica", label: "Jessica — feminina", gender: "f" },
  { id: "Laura", label: "Laura — feminina", gender: "f" },
  { id: "Liam", label: "Liam — masculina", gender: "m" },
  { id: "Lily", label: "Lily — feminina", gender: "f" },
  { id: "Matilda", label: "Matilda — feminina", gender: "f" },
  { id: "Rachel", label: "Rachel — feminina", gender: "f" },
  { id: "River", label: "River — neutra", gender: "neutral" },
  { id: "Roger", label: "Roger — masculina", gender: "m" },
  { id: "Sarah", label: "Sarah — feminina", gender: "f" },
  { id: "Will", label: "Will — masculina", gender: "m" },
].map((v) => ({ ...v, ages: OPEN_AGES, traits: NO_TRAITS, autoCast: false })) as readonly VoiceOption[];

// Gemini 3.1 Flash TTS: 30 vozes. Gênero = o publicado pela Google para estas vozes (docs do Chirp 3 HD, mesmos nomes),
// conferido pela altura média F0 de uma amostra pt-BR (coerente; Gacrux é feminina de tom grave, e Orus/Schedar
// masculinas que a medição leu uma oitava acima). Fora da escolha automática (autoCast: false).
const GEMINI_F = ["Achernar", "Aoede", "Autonoe", "Callirrhoe", "Despina", "Erinome", "Gacrux", "Kore", "Laomedeia", "Leda", "Pulcherrima", "Sulafat", "Vindemiatrix", "Zephyr"];
const GEMINI_M = ["Achird", "Algenib", "Algieba", "Alnilam", "Charon", "Enceladus", "Fenrir", "Iapetus", "Orus", "Puck", "Rasalgethi", "Sadachbia", "Sadaltager", "Schedar", "Umbriel", "Zubenelgenubi"];
export const GEMINI_VOICES = [...GEMINI_F.map((id) => ({ id, gender: "f" as const })), ...GEMINI_M.map((id) => ({ id, gender: "m" as const }))]
  .sort((a, b) => a.id.localeCompare(b.id))
  .map((v) => ({ ...v, label: `${v.id} — ${v.gender === "f" ? "feminina" : "masculina"}`, ages: OPEN_AGES, traits: NO_TRAITS, autoCast: false })) as readonly VoiceOption[];

export const VOICE_CATALOG: Record<TtsFamily, readonly VoiceOption[]> = {
  minimax: MINIMAX_VOICES,
  xai: XAI_VOICES,
  elevenlabs: ELEVENLABS_VOICES,
  gemini: GEMINI_VOICES,
};

const DEFAULT_NARRATOR: Record<TtsFamily, string> = { minimax: "CalmWoman", xai: "ara", elevenlabs: "Alice", gemini: "Kore" };

/** Modelos que o admin escolhe (por história e na narradora do Prazer Guiado), na ordem da lista. */
export const SELECTABLE_TTS_MODELS = [
  { model: DEFAULT_TTS_MODEL, family: "xai", label: "xAI" },
  { model: ELEVENLABS_TTS_MODEL, family: "elevenlabs", label: "ElevenLabs" },
  { model: GEMINI_TTS_MODEL, family: "gemini", label: "Gemini" },
  { model: MINIMAX_TTS_MODEL, family: "minimax", label: "MiniMax" },
] as const satisfies readonly { model: string; family: TtsFamily; label: string }[];

/** O modelo é um dos que o admin pode escolher? (valor aceito em stories.narrator_tts_model). */
export function isSelectableTtsModel(model: unknown): model is (typeof SELECTABLE_TTS_MODELS)[number]["model"] {
  return typeof model === "string" && SELECTABLE_TTS_MODELS.some((m) => m.model === model);
}

/** Rótulo curto do modelo ("xAI", "ElevenLabs", "Gemini", "MiniMax"); outro modelo: o próprio id. */
export function ttsModelLabel(model: string): string {
  return SELECTABLE_TTS_MODELS.find((m) => m.model === model)?.label ?? model;
}

/**
 * Famílias que RECUSAM texto sexual (testado ao vivo, 12/12/2026): ElevenLabs devolve HTTP 500 e o Gemini HTTP 400
 * ("content policy") em trechos com cena de sexo, até em frases curtas como "Eles fizeram sexo a noite inteira.". Só o xAI
 * (e o MiniMax) narram a cena. Serve para explicar o erro ao admin e para não repetir o pedido à toa.
 */
export function modelRefusesExplicit(model: string): boolean {
  const family = ttsFamily(model);
  return family === "elevenlabs" || family === "gemini";
}

/**
 * Idioma de TTS PADRÃO do xAI (BCP-47), usado só quando o pedido não diz o idioma da narração. O idioma de verdade vem de
 * `languages.tts_language` (por idioma da narração: "pt-BR", "en", "es", "fr"...). Sem `language`, falas curtas saem com
 * sotaque inglês; a Venice repassa o código ("pt" sozinho não teve efeito no teste, "pt-BR" sim).
 */
export const XAI_TTS_LANGUAGE = "pt-BR";

/**
 * `language` do pedido de TTS para o modelo. `language` = `languages.tts_language` do idioma da narração (fonte
 * principal): xAI e Gemini → ele (sem ele, XAI_TTS_LANGUAGE); ElevenLabs → só o código base ("pt-BR" → "pt"); MiniMax → nenhum (detecta sozinho e a API não documenta o código
 * dele); modelos de uma voz só (Kokoro etc.) → ele ou, sem ele, `fallback` (VENICE_TTS_LANGUAGE).
 */
export function ttsLanguageFor(model: string, fallback: string, language?: string | null): string | null {
  const family = ttsFamily(model);
  const wanted = language?.trim() || "";
  if (family === "xai") return wanted || XAI_TTS_LANGUAGE;
  // ElevenLabs: só código curto ISO 639-1 ("pt"; "pt-BR" volta 400 "Invalid request parameters: language").
  if (family === "elevenlabs") return (wanted || XAI_TTS_LANGUAGE).split("-")[0].toLowerCase();
  // Gemini: aceita BCP-47 ("pt-BR", "en"...).
  if (family === "gemini") return wanted || XAI_TTS_LANGUAGE;
  if (family === "minimax") return null;
  return wanted || fallback || null;
}

/** Vozes que a escolha automática usa (as demais só por escolha do admin). */
export function autoCastVoicesFor(model: string): readonly VoiceOption[] {
  return voicesFor(model).filter((v) => v.autoCast !== false);
}

/** Todas as vozes conhecidas (espelho de public.is_known_voice). */
export const ALL_VOICE_IDS: string[] = Object.values(VOICE_CATALOG).flatMap((list) => list.map((v) => v.id));

/** Família de vozes do modelo; null = modelo de uma voz só (ex.: tts-kokoro). */
export function ttsFamily(model: string): TtsFamily | null {
  if (/minimax/i.test(model)) return "minimax";
  if (/xai/i.test(model)) return "xai";
  if (/elevenlabs/i.test(model)) return "elevenlabs";
  if (/gemini/i.test(model)) return "gemini";
  return null;
}

/** Modelo com vozes por id (uma voz por personagem). */
export function isMultiVoiceModel(model: string) {
  return ttsFamily(model) !== null;
}

/** Vozes do modelo (vazio para modelos de uma voz só). */
export function voicesFor(model: string): readonly VoiceOption[] {
  const family = ttsFamily(model);
  return family ? VOICE_CATALOG[family] : [];
}

export function isVoiceFor(model: string, value: unknown): value is string {
  return typeof value === "string" && voicesFor(model).some((v) => v.id === value);
}

/** zod: voz válida para o modelo em uso. */
export function voiceIdSchemaFor(model: string) {
  return z.string().refine((v) => isVoiceFor(model, v), "Voz inválida para o modelo de narração atual.");
}

export function defaultNarratorVoice(model: string): string {
  const family = ttsFamily(model);
  return family ? DEFAULT_NARRATOR[family] : "";
}

/** Rótulo pt-BR de qualquer voz conhecida (de qualquer modelo). */
export function voiceLabel(id: string | null | undefined) {
  return ALL_VOICE_IDS.includes(id ?? "") ? (Object.values(VOICE_CATALOG).flat().find((v) => v.id === id)?.label ?? null) : null;
}

/** Texto curto de teste para pré-ouvir uma voz (≈150 caracteres). */
export const VOICE_SAMPLE_TEXT = "Ela me olhou devagar, sem pressa nenhuma. — Fica mais um pouco — pediu, baixinho, e o silêncio da sala fez o resto.";
/** Teto do trecho de teste (o admin cola um trecho real da história; ElevenLabs/Gemini cobram caro por caractere: ≈ US$ 0,03 no Gemini). */
export const VOICE_SAMPLE_MAX_CHARS = 400;

/** Texto de teste por idioma (pré-ouvir a voz no idioma da narração). Idioma sem texto próprio: o do inglês. */
export const VOICE_SAMPLE_TEXTS: Readonly<Record<string, string>> = {
  "pt-BR": VOICE_SAMPLE_TEXT,
  en: "She looked at me slowly, in no hurry at all. “Stay a little longer,” she asked, softly, and the quiet of the room did the rest.",
  es: "Me miró despacio, sin ninguna prisa. —Quédate un poco más —pidió, bajito, y el silencio de la sala hizo el resto.",
  fr: "Elle m’a regardé lentement, sans aucune hâte. « Reste encore un peu », a-t-elle demandé, tout bas, et le silence de la pièce a fait le reste.",
};

/** Texto de teste da voz no idioma (código de `languages`; "pt"/"en-US" valem pelo idioma base). */
export function voiceSampleText(language?: string | null): string {
  const code = builtinProfileCode(language);
  return VOICE_SAMPLE_TEXTS[code ?? "en"] ?? VOICE_SAMPLE_TEXTS.en;
}

// --- Gênero ---------------------------------------------------------------------------

const FEMALE_WORDS = /\b(woman|women|girl|lady|female|she|her|mulher|moça|menina|ela)\b/i;
const MALE_WORDS = /\b(man|men|boy|guy|male|he|his|him|homem|rapaz|menino|ele)\b/i;

/**
 * Gênero da personagem pelo texto de aparência/personalidade; sem pistas, pelo final do nome.
 * Com pistas dos dois gêneros, vale a que aparece PRIMEIRO: o texto começa pela aparência ("Brazilian man,
 * 37…"), e a personalidade costuma citar a outra pessoa ("sobe para checar se ela está bem").
 */
export function inferGender(text: string, name = ""): "f" | "m" | null {
  const f = text.search(FEMALE_WORDS);
  const m = text.search(MALE_WORDS);
  if (f !== -1 || m !== -1) {
    if (m === -1) return "f";
    if (f === -1) return "m";
    return f < m ? "f" : "m";
  }
  const first = name.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  if (first.length > 2 && /a$/.test(first)) return "f";
  return null;
}

// --- Sugestão ---------------------------------------------------------------------------

const TRAIT_WORDS: Record<VoiceTrait, RegExp> = {
  warm: /\b(doce|gentil|meig[ao]|ternura|terna?|delicad[ao]|sens[ií]vel|rom[âa]ntic[ao]|acolhedor|carinhos[ao]|warm|gentle|sweet|kind)\b/i,
  bold: /\b(expansiv[ao]|extrovertid[ao]|brincalh[ãa]o|brincalhona|animad[ao]|espont[âa]ne[ao]|alegre|ousad[ao]|energ[ée]tic[ao]|curios[ao]|impulsiv[ao]|bold|playful|outgoing)\b/i,
  calm: /\b(contid[ao]|reservad[ao]|calm[ao]|tranquil[ao]|discret[ao]|introspectiv[ao]|observador|paciente|serena?|quiet|reserved|calm)\b/i,
  authority: /\b(determinad[ao]|firme|l[ií]der|autorit[áa]ri[ao]|dominante|s[ée]ri[ao]|r[ií]gid[ao]|executiv[ao]|controlad[ao]|poderos[ao]|imponente|dominant|stern|confident)\b/i,
  elegant: /\b(elegante|sofisticad[ao]|refinad[ao]|charmos[ao]|cultivad[ao]|classud[ao]|elegant|refined|polished)\b/i,
  wise: /\b(experiente|s[áa]bi[ao]|madur[ao]|vivid[ao]|mentor[a]?|wise|seasoned)\b/i,
};

function hash(text: string) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

export type VoiceProfile = { name: string; age: number; personality?: string; visual?: string; gender?: "f" | "m" | null };

function score(voice: VoiceOption, p: VoiceProfile, text: string) {
  let s = 0;
  for (const trait of voice.traits) if (TRAIT_WORDS[trait].test(text)) s += 2;
  const [min, max] = voice.ages;
  s += p.age >= min && p.age <= max ? 1 : -Math.min(Math.abs(p.age < min ? min - p.age : p.age - max), 20) / 10;
  return s;
}

/**
 * Escolhe uma voz do modelo para a personagem: mesmo gênero, melhor casamento de idade/personalidade e,
 * em empate, um desempate estável pelo nome (nunca sorteio). Evita as vozes em `taken`. Acabaram as do
 * gênero: usa uma neutra livre; acabaram as neutras: qualquer livre; acabaram todas: repete.
 * Sem gênero conhecido, as neutras vêm primeiro. Só usa vozes com `autoCast` (boas em pt-BR); as demais
 * entram apenas se as boas acabarem.
 */
export function suggestVoice(profile: VoiceProfile, taken: ReadonlySet<string> = new Set(), model: string = DEFAULT_TTS_MODEL): string {
  const catalog = voicesFor(model);
  if (!catalog.length) throw new Error(`O modelo ${model} não tem vozes por personagem.`);
  const gender = profile.gender ?? inferGender(`${profile.visual ?? ""} ${profile.personality ?? ""}`, profile.name);
  const text = `${profile.personality ?? ""} ${profile.visual ?? ""}`;
  const free = (list: readonly VoiceOption[]) => list.filter((v) => !taken.has(v.id));
  const good = catalog.filter((v) => v.autoCast !== false);
  const of = (list: readonly VoiceOption[], g: VoiceGender) => list.filter((v) => v.gender === g);
  const candidates =
    [of(good, gender ?? "neutral"), of(good, "neutral"), of(catalog, gender ?? "neutral"), of(catalog, "neutral"), good, catalog].map(free).find((l) => l.length) ??
    [...good];
  const ranked = [...candidates].sort((a, b) => {
    const diff = score(b, profile, text) - score(a, profile, text);
    return diff !== 0 ? diff : hash(`${profile.name}:${a.id}`) - hash(`${profile.name}:${b.id}`);
  });
  return ranked[0].id;
}

/**
 * Elenco de uma história: reserva o narrador e distribui vozes distintas, todas do `model`.
 * Vozes já gravadas e válidas para o modelo são preservadas; as de outro modelo (ou nulas) recebem sugestão.
 */
export function assignCastVoices<T extends VoiceProfile & { id: string; voice?: string | null }>(
  characters: T[],
  narratorVoice?: string | null,
  model: string = DEFAULT_TTS_MODEL,
  opts: { narratorId?: string | null } = {},
): { narrator: string; voices: Map<string, string> } {
  // 1ª pessoa: a narradora é uma personagem do elenco, e o narrador usa a voz dela (sem reservar uma voz à parte).
  const narratorChar = opts.narratorId ? characters.find((c) => c.id === opts.narratorId) : undefined;
  if (narratorChar) {
    const taken = new Set<string>();
    const voices = new Map<string, string>();
    for (const c of characters) {
      if (isVoiceFor(model, c.voice)) {
        voices.set(c.id, c.voice);
        taken.add(c.voice);
      }
    }
    // A narradora escolhe primeiro; depois, os outros.
    for (const c of [narratorChar, ...characters.filter((o) => o !== narratorChar)]) {
      if (voices.has(c.id)) continue;
      const voice = suggestVoice(c, taken, model);
      voices.set(c.id, voice);
      taken.add(voice);
    }
    return { narrator: voices.get(narratorChar.id)!, voices };
  }
  const narrator = isVoiceFor(model, narratorVoice) ? narratorVoice : defaultNarratorVoice(model);
  const taken = new Set<string>([narrator]);
  const voices = new Map<string, string>();
  for (const c of characters) {
    if (isVoiceFor(model, c.voice)) {
      voices.set(c.id, c.voice);
      taken.add(c.voice);
    }
  }
  for (const c of characters) {
    if (voices.has(c.id)) continue;
    const voice = suggestVoice(c, taken, model);
    voices.set(c.id, voice);
    taken.add(voice);
  }
  return { narrator, voices };
}
