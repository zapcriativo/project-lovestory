-- Ponto de vista e conto anônimo enviado (Gerar com IA).
--
-- `point_of_view`: 'third' (padrão, histórias de sempre) ou 'first' (contada por uma personagem, no "eu").
-- `format`: 'story' (padrão) ou 'anonymous' (conto enviado por alguém anônimo: sempre 1ª pessoa, com assinatura
--   "Nome - Cidade"; ficção rotulada como tal, o nome é pseudônimo fictício).
-- `narrator_character_id`: a personagem que narra em 1ª pessoa (a voz do narrador é a dela).
-- `signature_name`/`signature_city`: assinatura do conto anônimo (NÃO entra no texto: é metadado, editável pelo admin).
-- Jobs derivados (renarrar, traduzir, ambiente, mais imagens) leem estas colunas para não perder o ponto de vista.
-- Sem mudança de RLS: são colunas de metadado de `stories` (mesmas regras de leitura/escrita).

alter table public.stories
  add column point_of_view text not null default 'third' check (point_of_view in ('third', 'first')),
  add column format text not null default 'story' check (format in ('story', 'anonymous')),
  add column narrator_character_id uuid references public.characters (id) on delete set null,
  add column signature_name text check (signature_name is null or char_length(signature_name) <= 60),
  add column signature_city text check (signature_city is null or char_length(signature_city) <= 60);

-- Conto anônimo é sempre em 1ª pessoa.
alter table public.stories
  add constraint stories_anonymous_first_person check (format <> 'anonymous' or point_of_view = 'first');

comment on column public.stories.point_of_view is 'Ponto de vista do texto: third (padrão) ou first (contada por narrator_character_id).';
comment on column public.stories.format is 'story (história) ou anonymous (conto anônimo enviado; sempre 1ª pessoa, com assinatura).';
comment on column public.stories.narrator_character_id is 'Personagem que narra em 1ª pessoa; nula em 3ª pessoa ou quando a personagem foi excluída.';
comment on column public.stories.signature_name is 'Assinatura do conto anônimo: nome fictício (o texto não leva a assinatura).';
comment on column public.stories.signature_city is 'Assinatura do conto anônimo: cidade (a do cenário).';

-- FK indexada (on delete set null varre a tabela sem índice).
create index stories_narrator_character_id_idx on public.stories (narrator_character_id) where narrator_character_id is not null;

-- Catálogo: colunas novas no fim (create or replace), para a página da história mostrar a assinatura.
create or replace view public.story_catalog
with (security_invoker = on) as
select
  s.id, s.slug, s.title, s.tagline, s.synopsis, s.cover_path, s.cover_alt, s.cover_brief,
  s.status, s.featured, s.publish_at, s.target_minutes, s.word_count, s.narration_seconds,
  (s.narration_path is not null) as has_narration,
  s.created_at, s.updated_at,
  fw.starts_at as free_since,
  fw.ends_at as free_until,
  (fw.starts_at is not null) as is_free_now,
  s.always_free,
  s.original_language,
  coalesce(
    (select array_agg(t.language order by t.language) from public.story_translations t
      where t.story_id = s.id and t.text_ready),
    '{}'::text[]
  ) as translated_languages,
  s.point_of_view,
  s.format,
  s.narrator_character_id,
  s.signature_name,
  s.signature_city
from public.stories s
left join lateral (
  select f.starts_at, f.ends_at from public.monthly_free_stories f
  where f.story_id = s.id and f.starts_at <= now() and f.ends_at > now()
  limit 1
) fw on true;

revoke all on public.story_catalog from anon;
