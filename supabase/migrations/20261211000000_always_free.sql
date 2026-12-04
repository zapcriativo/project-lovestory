-- Histórias "sempre grátis": abertas inteiras (texto + áudio + mídia) para qualquer conta logada 18+,
-- sem janela de tempo. O admin liga/desliga por história (stories.always_free).
--
-- A regra entra em public.is_free_now(), que já alimenta story_access → can_read_full → RLS de
-- story_contents/story_assets e o Storage (can_read_story_media). Lançamento (publicada e
-- publish_at <= agora) e 18+ continuam valendo: story_access checa isso antes de is_free_now.
--
-- Catálogo: a coluna story_catalog.is_free_now CONTINUA significando "grátis do mês vigente" (janela),
-- e a nova story_catalog.always_free diz "sempre grátis". Assim a interface distingue os dois selos.

alter table public.stories add column always_free boolean not null default false;
comment on column public.stories.always_free is
  'Sempre grátis: aberta inteira (texto + áudio) para qualquer conta logada 18+, sem prazo. Liga/desliga pelo admin.';

-- Mesma assinatura, segurança e grants da versão de 20261207000000_complete_stories.sql.
create or replace function public.is_free_now(p_story uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.stories s where s.id = p_story and s.always_free
  ) or exists (
    select 1 from public.monthly_free_stories f
    where f.story_id = p_story and f.starts_at <= now() and f.ends_at > now()
  );
$$;

comment on function public.is_free_now(uuid) is
  'Verdadeiro se a história está aberta a todas as contas agora: sempre grátis (stories.always_free) ou grátis do mês na janela.';

revoke execute on function public.is_free_now(uuid) from anon, public;
grant execute on function public.is_free_now(uuid) to authenticated;

-- Catálogo: mesmas colunas, mais always_free no fim (create or replace só aceita colunas novas no fim).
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
  s.always_free
from public.stories s
left join lateral (
  select f.starts_at, f.ends_at from public.monthly_free_stories f
  where f.story_id = s.id and f.starts_at <= now() and f.ends_at > now()
  limit 1
) fw on true;

comment on column public.story_catalog.is_free_now is 'Grátis do mês com a janela vigente (não inclui as sempre grátis; veja always_free).';
comment on column public.story_catalog.always_free is 'Sempre grátis (sem prazo).';

revoke all on public.story_catalog from anon;

-- Geração com IA: avatares das personagens novas (depois da bíblia, antes da capa).
alter type public.generation_step_kind add value if not exists 'avatars';
