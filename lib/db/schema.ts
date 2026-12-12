/**
 * Espelho (só para consultas tipadas) do schema `public`. A fonte da verdade continua sendo
 * `supabase/migrations/` (tabelas, RLS, funções): este arquivo NÃO gera migrations.
 *
 * Convenções:
 *  - nomes das propriedades = nomes das colunas (snake_case), para manter o formato que o app já usava;
 *  - timestamps viram string ISO (`tstz`), como o PostgREST devolvia;
 *  - `numeric` vem como string (o código já usa Number(...));
 *  - views (`story_catalog`, `character_catalog`, `category_catalog`, `series_catalog`) são `.existing()`: já existem no banco.
 */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  customType,
  date,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  pgView,
  primaryKey,
  smallint,
  text,
  uuid,
} from "drizzle-orm/pg-core";

/** timestamptz como string ISO 8601 ("2026-12-04T10:00:00.000Z"): ordena por texto e o Safari entende. */
const tstz = customType<{ data: string; driverData: string }>({
  dataType: () => "timestamp with time zone",
  fromDriver: (value) => new Date(value).toISOString(),
  toDriver: (value) => value,
});
const now = sql`now()`;

// --- Enums -------------------------------------------------------------------------------
export const age_verification_status = pgEnum("age_verification_status", ["pending", "self_declared", "verified", "rejected"]);
export const asset_kind = pgEnum("asset_kind", ["image", "audio", "ambient", "intimate_image", "music", "listen_image", "ambient_scene"]);
export const character_kind = pgEnum("character_kind", ["individual", "couple"]);
export const generation_status = pgEnum("generation_status", ["running", "paused", "done", "failed", "canceled"]);
export const generation_step_kind = pgEnum("generation_step_kind", [
  "bible",
  "cover",
  "chapter_text",
  "chapter_image",
  "narration",
  "ambient",
  "outline",
  "part_text",
  "scene_image",
  "avatars",
  "intimate_scene",
  "intimate_image",
  "music",
  "listen_images",
  "ambient_plan",
  "translate_text",
  "translate_meta",
]);
export const generation_step_status = pgEnum("generation_step_status", ["pending", "running", "waiting", "done", "failed", "skipped"]);
export const story_status = pgEnum("story_status", ["draft", "published"]);
export const subscription_status = pgEnum("subscription_status", ["active", "canceled", "past_due", "expired"]);
export const tag_kind = pgEnum("tag_kind", ["representation", "style", "intensity"]);
export const user_role = pgEnum("user_role", ["reader", "admin"]);

// --- Tabelas -----------------------------------------------------------------------------
export const profiles = pgTable("profiles", {
  id: uuid("id").primaryKey().notNull(),
  display_name: text("display_name"),
  birth_date: date("birth_date", { mode: "string" }),
  adult_confirmed_at: tstz("adult_confirmed_at"),
  terms_accepted_at: tstz("terms_accepted_at"),
  age_verification_status: age_verification_status("age_verification_status").default("pending").notNull(),
  role: user_role("role").default("reader").notNull(),
  /** Idioma escolhido pela pessoa (FK languages.code); nulo = ainda não escolheu. */
  locale: text("locale"),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Idiomas do site (conteúdo e interface). pt-BR é o padrão e não pode ser desativado nem removido. */
export const languages = pgTable("languages", {
  /** BCP-47 (pt-BR, en, es, fr...). */
  code: text("code").primaryKey().notNull(),
  name: text("name").notNull(),
  native_name: text("native_name").notNull(),
  /** Código enviado ao TTS ao narrar neste idioma. */
  tts_language: text("tts_language").notNull(),
  enabled: boolean("enabled").default(true).notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
  is_default: boolean("is_default").default(false).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

export const subscriptions = pgTable("subscriptions", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  user_id: uuid("user_id").notNull().unique(),
  provider: text("provider").notNull(),
  provider_ref: text("provider_ref"),
  status: subscription_status("status").notNull(),
  current_period_end: tstz("current_period_end").notNull(),
  cancel_at_period_end: boolean("cancel_at_period_end").default(false).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Premium concedido pelo admin (sem assinatura, sem data de fim). Escrita só por `public.set_premium_grant()`. */
export const premium_grants = pgTable("premium_grants", {
  user_id: uuid("user_id").primaryKey().notNull(),
  granted_by: uuid("granted_by"),
  granted_at: tstz("granted_at").default(now).notNull(),
});

/** Imagens de referência de pose por ato da cena íntima (só admin; arquivos no bucket lógico `act-references`). */
export const act_references = pgTable("act_references", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  act_id: text("act_id").notNull(),
  path: text("path").notNull().unique(),
  position: integer("position").default(0).notNull(),
  created_by: uuid("created_by"),
  created_at: tstz("created_at").default(now).notNull(),
});

/** Histórico de concessões/retiradas de Premium (só admin lê). */
export const premium_grant_log = pgTable("premium_grant_log", {
  id: bigint("id", { mode: "number" }).primaryKey().notNull(),
  user_id: uuid("user_id").notNull(),
  granted: boolean("granted").notNull(),
  changed_by: uuid("changed_by"),
  changed_at: tstz("changed_at").default(now).notNull(),
});

export const stories = pgTable("stories", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  tagline: text("tagline"),
  synopsis: text("synopsis").default("").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  cover_brief: text("cover_brief"),
  /** Paleta / direção de arte das ilustrações (inglês); nulo = história antiga (paleta antiga). */
  art_direction: text("art_direction"),
  status: story_status("status").default("draft").notNull(),
  featured: boolean("featured").default(false).notNull(),
  publish_at: tstz("publish_at"),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
  narrator_voice: text("narrator_voice"),
  narrator_tts_model: text("narrator_tts_model"),
  target_minutes: integer("target_minutes"),
  word_count: integer("word_count").default(0).notNull(),
  narration_path: text("narration_path"),
  narration_seconds: integer("narration_seconds"),
  always_free: boolean("always_free").default(false).notNull(),
  /** Idioma do texto em stories/story_contents (o original); as traduções ficam em story_translations. */
  original_language: text("original_language").default("pt-BR").notNull(),
  /** Ponto de vista do texto: "third" (padrão) ou "first" (contada por narrator_character_id). */
  point_of_view: text("point_of_view").default("third").notNull(),
  /** "story" (padrão) ou "anonymous" (conto anônimo enviado: sempre 1ª pessoa, com assinatura). */
  format: text("format").default("story").notNull(),
  /** Personagem que narra em 1ª pessoa (a voz do narrador é a dela). */
  narrator_character_id: uuid("narrator_character_id"),
  /** Assinatura do conto anônimo (nome fictício e cidade); NÃO faz parte do texto. */
  signature_name: text("signature_name"),
  signature_city: text("signature_city"),
  /** Época do cenário (lib/eras.ts): contemporary (padrão) | twentieth | nineteenth | eighteenth | renaissance | medieval | ancient. */
  era: text("era").default("contemporary").notNull(),
  /** Público-alvo: voltada para quem tem 30+, 40+ ou 50+; nulo = todos os adultos. */
  audience_min_age: integer("audience_min_age"),
  /** Estilo da capa (lib/ai/cover-style.ts): "sensual" (sugestiva, nunca explícita) | "romantic"; nulo = "romantic". */
  cover_style: text("cover_style"),
});

export const story_contents = pgTable("story_contents", {
  story_id: uuid("story_id").primaryKey().notNull(),
  body: text("body").default("").notNull(),
  /** Coluna gerada pelo banco (story_sample_cut(body)); só leitura. */
  sample: text("sample").generatedAlwaysAs(sql`story_sample_cut(body)`),
  updated_at: tstz("updated_at").default(now).notNull(),
  main_scene: jsonb("main_scene"),
  listen_plan: jsonb("listen_plan"),
  ambient_plan: jsonb("ambient_plan"),
});

/** Texto anterior de uma história, guardado ao substituí-lo pelo "Gerar novo texto com IA" (só admin; um por história). */
export const story_text_backups = pgTable("story_text_backups", {
  story_id: uuid("story_id").primaryKey().notNull(),
  body: text("body").notNull(),
  main_scene: jsonb("main_scene"),
  listen_plan: jsonb("listen_plan"),
  ambient_plan: jsonb("ambient_plan"),
  job_id: uuid("job_id"),
  replaced_by: uuid("replaced_by"),
  replaced_at: tstz("replaced_at").default(now).notNull(),
});

export const story_assets = pgTable("story_assets", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  story_id: uuid("story_id").notNull(),
  kind: asset_kind("kind").notNull(),
  path: text("path").notNull(),
  caption: text("caption"),
  created_at: tstz("created_at").default(now).notNull(),
});

/**
 * Tradução de uma história: METADADOS (legíveis por quem enxerga a história lançada; sem o corpo). O corpo fica em
 * `story_translation_contents` (só com acesso completo). `text_ready`/`word_count` são mantidos por trigger.
 */
export const story_translations = pgTable(
  "story_translations",
  {
    story_id: uuid("story_id").notNull(),
    language: text("language").notNull(),
    title: text("title").default("").notNull(),
    tagline: text("tagline"),
    synopsis: text("synopsis").default("").notNull(),
    cover_alt: text("cover_alt"),
    text_ready: boolean("text_ready").default(false).notNull(),
    word_count: integer("word_count").default(0).notNull(),
    /** story-media/<story_id>/<lang>/narracao-xxxx.mp3 (URL só assinada com acesso completo). */
    narration_path: text("narration_path"),
    narration_seconds: integer("narration_seconds"),
    /** md5(story_contents.body) do original quando a tradução foi feita. */
    source_hash: text("source_hash"),
    created_at: tstz("created_at").default(now).notNull(),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.story_id, t.language] })],
);

/** Corpo traduzido (RLS: só can_read_full), amostra gerada pelo banco por idioma e tempos da narração deste idioma. */
export const story_translation_contents = pgTable(
  "story_translation_contents",
  {
    story_id: uuid("story_id").notNull(),
    language: text("language").notNull(),
    body: text("body").default("").notNull(),
    /** Coluna gerada pelo banco (story_sample_cut(body)); só leitura. */
    sample: text("sample").generatedAlwaysAs(sql`story_sample_cut(body)`),
    /** Segundos em que cada parágrafo começa na narração deste idioma (número[]); nulo = estimar. */
    paragraph_seconds: jsonb("paragraph_seconds"),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.story_id, t.language] })],
);

export const monthly_free_stories = pgTable("monthly_free_stories", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  story_id: uuid("story_id").notNull(),
  starts_at: tstz("starts_at").notNull(),
  ends_at: tstz("ends_at").notNull(),
  created_by: uuid("created_by"),
  created_at: tstz("created_at").default(now).notNull(),
});

export const tags = pgTable("tags", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  kind: tag_kind("kind").notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
});

export const story_tags = pgTable(
  "story_tags",
  {
    story_id: uuid("story_id").notNull(),
    tag_id: uuid("tag_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.story_id, t.tag_id] })],
);

export const characters = pgTable("characters", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  kind: character_kind("kind").default("individual").notNull(),
  origin_country: text("origin_country"),
  age: integer("age"),
  bio: text("bio").default("").notNull(),
  personality: text("personality").default("").notNull(),
  visual: text("visual").default("").notNull(),
  avatar_path: text("avatar_path"),
  avatar_alt: text("avatar_alt"),
  status: story_status("status").default("draft").notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
  voice: text("voice"),
});

export const character_members = pgTable(
  "character_members",
  {
    couple_id: uuid("couple_id").notNull(),
    member_id: uuid("member_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.couple_id, t.member_id] })],
);

export const story_characters = pgTable(
  "story_characters",
  {
    story_id: uuid("story_id").notNull(),
    character_id: uuid("character_id").notNull(),
    role: text("role").$type<"protagonist" | "supporting">().default("protagonist").notNull(),
  },
  (t) => [primaryKey({ columns: [t.story_id, t.character_id] })],
);

export const character_follows = pgTable(
  "character_follows",
  {
    user_id: uuid("user_id").notNull(),
    character_id: uuid("character_id").notNull(),
    created_at: tstz("created_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.character_id] })],
);

/** Categorias (temas) com página própria e briefing base do "Gerar com IA". Uma história pode ter várias. */
export const categories = pgTable("categories", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description").default("").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  brief_theme: text("brief_theme").default("").notNull(),
  brief_context: text("brief_context").default("").notNull(),
  published: boolean("published").default(false).notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

export const story_categories = pgTable(
  "story_categories",
  {
    story_id: uuid("story_id").notNull(),
    category_id: uuid("category_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.story_id, t.category_id] })],
);

/** Séries: agrupam histórias em ordem; dono opcional (personagem ou casal). */
export const series = pgTable("series", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  title: text("title").notNull(),
  synopsis: text("synopsis").default("").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  character_id: uuid("character_id"),
  published: boolean("published").default(false).notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Uma história em no máximo uma série (PK em story_id); `position` 1, 2, 3... (única por série, pode ter lacunas). */
export const series_stories = pgTable("series_stories", {
  story_id: uuid("story_id").primaryKey().notNull(),
  series_id: uuid("series_id").notNull(),
  position: integer("position").notNull(),
});

// --- Prazer Guiado (migration 20261225000000) -------------------------------------------------

/** Narradoras do Prazer Guiado (voz xAI, velocidade, avatar em character-avatars/guia-<id>/). */
export const guided_narrators = pgTable("guided_narrators", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  name: text("name").notNull(),
  description: text("description").default("").notNull(),
  visual: text("visual").default("").notNull(),
  voice: text("voice").default("ara").notNull(),
  tts_model: text("tts_model").default("tts-xai-v1").notNull(),
  /** numeric(3,2): string. */
  speed: numeric("speed", { precision: 3, scale: 2 }).default("0.90").notNull(),
  avatar_path: text("avatar_path"),
  avatar_alt: text("avatar_alt"),
  published: boolean("published").default(false).notNull(),
  is_default: boolean("is_default").default(false).notNull(),
  sort_order: integer("sort_order").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Passos de aquecimento e atos (catálogo, ilustração em guided-media/atos/). */
export const guided_acts = pgTable("guided_acts", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  /** 'aquecimento' | 'ato' | 'final' (o final é o último segmento da sessão). */
  phase: text("phase").$type<"aquecimento" | "ato" | "final">().notNull(),
  /** 'aquecimento' | 'exibicao' | 'masturbacao' | 'oral' | 'posicao' | 'anal' | 'final' ('final' só na fase final, e vice-versa). */
  category: text("category").$type<"aquecimento" | "exibicao" | "masturbacao" | "oral" | "posicao" | "anal" | "final">().default("posicao").notNull(),
  description: text("description").default("").notNull(),
  furniture: text("furniture").array().default(sql`'{}'::text[]`).notNull(),
  tags: text("tags").array().default(sql`'{}'::text[]`).notNull(),
  toys: text("toys").array().default(sql`'{}'::text[]`).notNull(),
  required_toy: text("required_toy"),
  min_seconds: integer("min_seconds").default(180).notNull(),
  max_seconds: integer("max_seconds").default(300).notNull(),
  image_path: text("image_path"),
  image_prompt: text("image_prompt").default("").notNull(),
  story_act_id: text("story_act_id"),
  published: boolean("published").default(false).notNull(),
  position: integer("position").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Falas da narradora (act_id null = banco geral). Texto novo sem áudio novo: o banco limpa o áudio antigo. */
export const guided_lines = pgTable("guided_lines", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  act_id: uuid("act_id"),
  /**
   * 'intro' | 'instrucao' | 'incentivo' | 'brinquedo' | 'transicao' | 'final' | 'continuar' | 'pular' (as duas últimas, do
   * banco geral, vêm da migration 20261229000000).
   */
  kind: text("kind").$type<"intro" | "instrucao" | "incentivo" | "brinquedo" | "transicao" | "final" | "continuar" | "pular">().notNull(),
  level: smallint("level").$type<1 | 2>().notNull(),
  toy: text("toy"),
  text: text("text").notNull(),
  audio_path: text("audio_path"),
  /** numeric(6,2): string. */
  audio_seconds: numeric("audio_seconds", { precision: 6, scale: 2 }),
  /**
   * Fala com marca de música ([playmusic]/[pausemusic]): uma entrada por parte, `{ path, seconds, music, text }` (`path` null =
   * parte final só com a ação). `audio_path`/`audio_seconds` = primeira parte falada / soma. null = um arquivo só.
   */
  audio_parts: jsonb("audio_parts").$type<{ path: string | null; seconds: number; music: "play" | "pause" | null; text: string }[] | null>(),
  voice: text("voice"),
  /** 'auto' | 'soft' | 'plain': como o TTS xAI entrega a fala (padrão: soft; auto decide pelo tipo). */
  delivery: text("delivery").$type<"auto" | "soft" | "plain">().default("soft").notNull(),
  /** Versão do estilo do texto: 1 = antes de dez/2026 (robótico), 2 = conversa natural. */
  style_version: smallint("style_version").default(1).notNull(),
  published: boolean("published").default(false).notNull(),
  position: integer("position").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Músicas de fundo (prompt = estilo; o prefixo é montado ao gerar). */
export const guided_music = pgTable("guided_music", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  title: text("title").notNull(),
  prompt: text("prompt").notNull(),
  model: text("model").default("sonilo-v1-1-music").notNull(),
  seconds: integer("seconds").default(90).notNull(),
  queue_id: text("queue_id"),
  audio_path: text("audio_path"),
  published: boolean("published").default(false).notNull(),
  position: integer("position").default(0).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

/** Sessões iniciadas (métrica; a dona lê as suas, admin lê todas). */
export const guided_sessions = pgTable("guided_sessions", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  user_id: uuid("user_id").notNull(),
  options: jsonb("options").default({}).notNull(),
  planned_seconds: integer("planned_seconds").default(0).notNull(),
  /** Obsoleto: antes marcava a sessão só com a introdução (conta grátis). Sessões novas sempre false. */
  locked: boolean("locked").default(false).notNull(),
  /** true = a sessão grátis da conta (no máximo uma por conta, para sempre: índice único parcial). */
  free_trial: boolean("free_trial").default(false).notNull(),
  created_at: tstz("created_at").default(now).notNull(),
});

/** Traduções de taxonomia (sem tradução, cai no original). */
export const category_translations = pgTable(
  "category_translations",
  {
    category_id: uuid("category_id").notNull(),
    language: text("language").notNull(),
    name: text("name").default("").notNull(),
    description: text("description").default("").notNull(),
    cover_alt: text("cover_alt"),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.category_id, t.language] })],
);

export const series_translations = pgTable(
  "series_translations",
  {
    series_id: uuid("series_id").notNull(),
    language: text("language").notNull(),
    title: text("title").default("").notNull(),
    synopsis: text("synopsis").default("").notNull(),
    cover_alt: text("cover_alt"),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.series_id, t.language] })],
);

export const character_translations = pgTable(
  "character_translations",
  {
    character_id: uuid("character_id").notNull(),
    language: text("language").notNull(),
    /** Só quando for adaptar o nome (nulo/vazio = o do original). */
    name: text("name"),
    bio: text("bio").default("").notNull(),
    avatar_alt: text("avatar_alt"),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.character_id, t.language] })],
);

export const tag_translations = pgTable(
  "tag_translations",
  {
    tag_id: uuid("tag_id").notNull(),
    language: text("language").notNull(),
    name: text("name").default("").notNull(),
    updated_at: tstz("updated_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.tag_id, t.language] })],
);

export const library_entries = pgTable(
  "library_entries",
  {
    user_id: uuid("user_id").notNull(),
    story_id: uuid("story_id").notNull(),
    followed_at: tstz("followed_at").default(now).notNull(),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.story_id] })],
);

export const reading_progress = pgTable(
  "reading_progress",
  {
    user_id: uuid("user_id").notNull(),
    story_id: uuid("story_id").notNull(),
    /** numeric(5,4): string. */
    position: numeric("position", { precision: 5, scale: 4 }).default("0").notNull(),
    updated_at: tstz("updated_at").default(now).notNull(),
    /** numeric(10,2): string. */
    audio_seconds: numeric("audio_seconds", { precision: 10, scale: 2 }).default("0").notNull(),
    /** Idioma da narração a que audio_seconds se refere (nulo = a do idioma original). */
    audio_language: text("audio_language"),
  },
  (t) => [primaryKey({ columns: [t.user_id, t.story_id] })],
);

export const generation_jobs = pgTable("generation_jobs", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  story_id: uuid("story_id"),
  created_by: uuid("created_by"),
  theme: text("theme").notNull(),
  context_prompt: text("context_prompt").default("").notNull(),
  settings: jsonb("settings").default({}).notNull(),
  bible: jsonb("bible"),
  status: generation_status("status").default("running").notNull(),
  error: text("error"),
  /** numeric(10,4): string. */
  cost_usd: numeric("cost_usd", { precision: 10, scale: 4 }).default("0").notNull(),
  created_at: tstz("created_at").default(now).notNull(),
  updated_at: tstz("updated_at").default(now).notNull(),
});

export const generation_steps = pgTable("generation_steps", {
  id: uuid("id").defaultRandom().primaryKey().notNull(),
  job_id: uuid("job_id").notNull(),
  position: integer("position").notNull(),
  kind: generation_step_kind("kind").notNull(),
  part_number: integer("part_number"),
  /** Idioma de destino do passo (traduções e narração de tradução); nulo = idioma original. */
  language: text("language"),
  status: generation_step_status("status").default("pending").notNull(),
  attempts: integer("attempts").default(0).notNull(),
  external_id: text("external_id"),
  result: jsonb("result"),
  error: text("error"),
  started_at: tstz("started_at"),
  finished_at: tstz("finished_at"),
});

// --- Views (já existem no banco; security_invoker, então o RLS de quem consulta vale) ---------
export const character_catalog = pgView("character_catalog", {
  id: uuid("id").notNull(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  kind: character_kind("kind").notNull(),
  origin_country: text("origin_country"),
  age: integer("age"),
  bio: text("bio").notNull(),
  personality: text("personality").notNull(),
  visual: text("visual").notNull(),
  avatar_path: text("avatar_path"),
  avatar_alt: text("avatar_alt"),
  status: story_status("status").notNull(),
  sort_order: integer("sort_order").notNull(),
  created_at: tstz("created_at").notNull(),
  updated_at: tstz("updated_at").notNull(),
  voice: text("voice"),
  published_stories: integer("published_stories"),
  origins: text("origins").array(),
  latest_publish_at: tstz("latest_publish_at"),
  protagonist_stories: integer("protagonist_stories"),
}).existing();

export const story_catalog = pgView("story_catalog", {
  id: uuid("id").notNull(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  tagline: text("tagline"),
  synopsis: text("synopsis").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  cover_brief: text("cover_brief"),
  status: story_status("status").notNull(),
  featured: boolean("featured").notNull(),
  publish_at: tstz("publish_at"),
  target_minutes: integer("target_minutes"),
  word_count: integer("word_count").notNull(),
  narration_seconds: integer("narration_seconds"),
  has_narration: boolean("has_narration"),
  created_at: tstz("created_at").notNull(),
  updated_at: tstz("updated_at").notNull(),
  free_since: tstz("free_since"),
  free_until: tstz("free_until"),
  is_free_now: boolean("is_free_now"),
  always_free: boolean("always_free").notNull(),
  /** Idioma do texto original. */
  original_language: text("original_language").notNull(),
  /** Idiomas das traduções com texto pronto (sem o original). */
  translated_languages: text("translated_languages").array().notNull(),
  point_of_view: text("point_of_view").notNull(),
  format: text("format").notNull(),
  narrator_character_id: uuid("narrator_character_id"),
  signature_name: text("signature_name"),
  signature_city: text("signature_city"),
  era: text("era").notNull(),
  audience_min_age: integer("audience_min_age"),
  /** Idade média (inteira) das personagens individuais publicadas do elenco; null sem idades. */
  avg_age: integer("avg_age"),
}).existing();

export const category_catalog = pgView("category_catalog", {
  id: uuid("id").notNull(),
  slug: text("slug").notNull(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  brief_theme: text("brief_theme").notNull(),
  brief_context: text("brief_context").notNull(),
  published: boolean("published").notNull(),
  sort_order: integer("sort_order").notNull(),
  created_at: tstz("created_at").notNull(),
  updated_at: tstz("updated_at").notNull(),
  published_stories: integer("published_stories"),
}).existing();

export const series_catalog = pgView("series_catalog", {
  id: uuid("id").notNull(),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  synopsis: text("synopsis").notNull(),
  cover_path: text("cover_path"),
  cover_alt: text("cover_alt"),
  character_id: uuid("character_id"),
  published: boolean("published").notNull(),
  sort_order: integer("sort_order").notNull(),
  created_at: tstz("created_at").notNull(),
  updated_at: tstz("updated_at").notNull(),
  published_stories: integer("published_stories"),
  owner_name: text("owner_name"),
  owner_slug: text("owner_slug"),
  owner_kind: character_kind("owner_kind"),
}).existing();
