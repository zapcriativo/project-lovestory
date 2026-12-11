-- Época, público-alvo e idade média das personagens (filtros do catálogo; histórias de época).
--
-- `stories.era`: época do cenário (lista fixa; padrão 'contemporary'). `lib/eras.ts` espelha a lista.
--   contemporary (hoje) · twentieth (séc. XX, 1900-1970) · nineteenth (séc. XIX) · eighteenth (séc. XVIII)
--   · renaissance (séc. XV-XVII) · medieval · ancient (antiguidade)
-- `stories.audience_min_age`: público-alvo da história, voltada para quem tem 30+/40+/50+ (nulo = todos os adultos).
--   Decisão de produto: é campo da HISTÓRIA (editado pelo admin e preenchido na geração com IA), não da categoria.
-- `story_catalog.avg_age`: idade média (inteira, arredondada) das personagens INDIVIDUAIS visíveis do elenco; casal conta
--   pelos membros (cada pessoa uma vez); idade nula é ignorada; sem nenhuma idade conhecida = nulo. Só personagens
--   publicadas entram (como em castByStory), então rascunho de personagem nunca vaza pela média. A view é
--   security_invoker: o RLS de quem consulta vale (visitante só vê história lançada, como antes).
-- Sem mudança de RLS nem de story_access: o acesso continua por história e não depende destes campos.

alter table public.stories
  add column era text not null default 'contemporary',
  add column audience_min_age int;

alter table public.stories
  add constraint stories_era_check
    check (era in ('contemporary', 'twentieth', 'nineteenth', 'eighteenth', 'renaissance', 'medieval', 'ancient')),
  add constraint stories_audience_min_age_check
    check (audience_min_age is null or audience_min_age in (30, 40, 50));

comment on column public.stories.era is 'Época do cenário: contemporary (padrão), twentieth, nineteenth, eighteenth, renaissance, medieval, ancient.';
comment on column public.stories.audience_min_age is 'Público-alvo: voltada para quem tem 30+, 40+ ou 50+; nulo = todos os adultos.';

-- Colunas novas no fim (create or replace view).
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
  s.signature_city,
  s.era,
  s.audience_min_age,
  (
    select round(avg(p.age))::int
    from public.characters p
    where p.age is not null
      and p.status = 'published'
      and p.kind = 'individual'
      and p.id in (
        select sc.character_id from public.story_characters sc where sc.story_id = s.id
        union
        select cm.member_id
        from public.story_characters sc
        join public.character_members cm on cm.couple_id = sc.character_id
        where sc.story_id = s.id
      )
  ) as avg_age
from public.stories s
left join lateral (
  select f.starts_at, f.ends_at from public.monthly_free_stories f
  where f.story_id = s.id and f.starts_at <= now() and f.ends_at > now()
  limit 1
) fw on true;

comment on column public.story_catalog.era is 'Época do cenário (stories.era).';
comment on column public.story_catalog.audience_min_age is 'Público-alvo 30/40/50 (nulo = todos os adultos).';
comment on column public.story_catalog.avg_age is 'Idade média arredondada das personagens individuais publicadas do elenco (casal pelos membros); nulo sem idades.';

revoke all on public.story_catalog from anon;
grant select on public.story_catalog to anon;
