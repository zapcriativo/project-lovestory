-- Círculos do /descobrir só com personagens principais.
-- Acrescenta à view character_catalog a coluna protagonist_stories: quantas histórias
-- visíveis (published e publish_at <= now()) têm a personagem como protagonista.
-- Mesma regra de published_stories: a individual também conta as histórias em que o
-- casal de que faz parte é protagonista. A visibilidade é filtrada explicitamente,
-- então admin (que pela RLS vê rascunhos) recebe o mesmo número que a leitora.
-- create or replace: as colunas existentes ficam iguais e na mesma ordem; a nova vai no fim.

create or replace view public.character_catalog
with (security_invoker = on) as
select
  c.*,
  (
    select count(distinct s.id)::int
    from public.stories s
    where s.status = 'published' and s.publish_at <= now()
      and s.id in (
        select sc.story_id from public.story_characters sc where sc.character_id = c.id
        union
        select sc.story_id
        from public.story_characters sc
        join public.character_members m on m.couple_id = sc.character_id
        where m.member_id = c.id
      )
  ) as published_stories,
  case
    when c.kind = 'couple' then coalesce(
      (select array_agg(distinct m_ch.origin_country order by m_ch.origin_country)
         from public.character_members m
         join public.characters m_ch on m_ch.id = m.member_id
        where m.couple_id = c.id and m_ch.origin_country is not null),
      '{}'::text[]
    )
    when c.origin_country is null then '{}'::text[]
    else array[c.origin_country]
  end as origins,
  (
    select max(s.publish_at)
    from public.stories s
    where s.status = 'published' and s.publish_at <= now()
      and s.id in (
        select sc.story_id from public.story_characters sc where sc.character_id = c.id
        union
        select sc.story_id
        from public.story_characters sc
        join public.character_members m on m.couple_id = sc.character_id
        where m.member_id = c.id
      )
  ) as latest_publish_at,
  (
    select count(distinct s.id)::int
    from public.stories s
    where s.status = 'published' and s.publish_at <= now()
      and s.id in (
        select sc.story_id from public.story_characters sc
        where sc.character_id = c.id and sc.role = 'protagonist'
        union
        select sc.story_id
        from public.story_characters sc
        join public.character_members m on m.couple_id = sc.character_id
        where m.member_id = c.id and sc.role = 'protagonist'
      )
  ) as protagonist_stories
from public.characters c;

comment on column public.character_catalog.protagonist_stories is
  'Histórias visíveis (published e publish_at <= now()) em que a personagem (ou um casal de que faz parte) é protagonista. Filtra os círculos do /descobrir.';

revoke all on public.character_catalog from anon;
