-- Histórias completas: cada história é UM texto, do começo ao fim, com UMA narração.
-- Lançamento agendado pelo admin (publish_at livre). Acesso:
--   * Premium (ou cancelada dentro do período) → texto e áudio completos;
--   * "grátis do mês" (janela escolhida pelo admin) → completo para todas as contas logadas;
--   * conta grátis → só a AMOSTRA (início até ~25% do texto, cortada em fim de parágrafo), sem áudio.
-- Saem: capítulos, vagas grátis, capítulo 1 livre, tier grátis/Premium por história e calendário semanal.
-- O corpo completo só sai do Postgres para quem tem acesso completo (RLS); a amostra sai por função
-- SECURITY DEFINER e é calculada aqui (coluna gerada), então nenhuma escrita consegue esquecê-la.

-------------------------------------------------------------------------------
-- 0. O que depende do modelo antigo
-------------------------------------------------------------------------------
drop view if exists public.story_catalog;
drop view if exists public.character_catalog;

drop policy if exists "chapter-media: read if allowed" on storage.objects;
drop function if exists public.can_read_media(text);
drop function if exists public.follow_story(uuid);
drop function if exists public.free_slots_used();

-------------------------------------------------------------------------------
-- 1. Texto: regras puras (espelho de lib/story-text.ts — sampleCut/countWords)
-------------------------------------------------------------------------------

-- Blocos do texto (separados por linha em branco), sem vazios e sem marcadores {{asset:...}}.
create function public.story_text_chunks(p_body text)
returns text[]
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(array_agg(t.chunk order by t.i), '{}'::text[])
  from (
    select regexp_replace(raw, '^\s+|\s+$', '', 'g') as chunk, i
    from unnest(regexp_split_to_array(replace(coalesce(p_body, ''), E'\r\n', E'\n'), E'\\n\\s*\\n')) with ordinality as u(raw, i)
  ) t
  where t.chunk <> '' and t.chunk !~* '^\{\{asset:[0-9a-f-]{36}\}\}$';
$$;

-- "Peso" do texto: soma dos caracteres dos blocos (base do corte e da proporção da amostra).
create function public.story_text_weight(p_body text)
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(sum(char_length(c)), 0)::int from unnest(public.story_text_chunks(p_body)) as c;
$$;

-- Amostra: do início até o fim de parágrafo mais próximo de `p_fraction` do texto (mínimo 1 parágrafo).
-- Texto de um parágrafo só: corta no último fim de frase antes do alvo (ou no último espaço).
-- Sem imagens/áudios (os marcadores saem) e sem separador de cena pendurado no fim.
create function public.story_sample_cut(p_body text, p_fraction real default 0.25)
returns text
language plpgsql
immutable
parallel safe
set search_path = ''
as $$
declare
  v_chunks text[] := public.story_text_chunks(p_body);
  v_n int := coalesce(array_length(v_chunks, 1), 0);
  v_total bigint := 0;
  v_target double precision;
  v_cum bigint := 0;
  v_prev bigint := 0;
  v_k int := 0;
  v_limit int;
  v_cut text;
begin
  if v_n = 0 then
    return '';
  end if;
  for i in 1..v_n loop
    v_total := v_total + char_length(v_chunks[i]);
  end loop;
  v_target := v_total * p_fraction;

  if v_n = 1 then
    v_limit := floor(v_target)::int;
    v_cut := substring(left(v_chunks[1], v_limit + 1) from '^(.*[.!?…]["”»]?)\s');
    if v_cut is null or v_cut = '' then
      v_cut := substring(left(v_chunks[1], v_limit) from '^(.*\S)\s');
    end if;
    if v_cut is null or v_cut = '' then
      v_cut := left(v_chunks[1], v_limit);
    end if;
    return v_cut;
  end if;

  for i in 1..v_n loop
    v_cum := v_cum + char_length(v_chunks[i]);
    if v_cum >= v_target then
      v_k := case when i > 1 and (v_target - v_prev) < (v_cum - v_target) then i - 1 else i end;
      exit;
    end if;
    v_prev := v_cum;
  end loop;

  while v_k > 1 and v_chunks[v_k] ~ '^(-{3,}|\*\*\*)$' loop
    v_k := v_k - 1;
  end loop;
  return array_to_string(v_chunks[1:v_k], E'\n\n');
end;
$$;

-- Palavras do texto, ignorando marcadores e markdown (espelho de countWords).
create function public.count_words(p_body text)
returns int
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case when cleaned = '' then 0 else coalesce(array_length(regexp_split_to_array(cleaned, '\s+'), 1), 0) end
  from (
    select regexp_replace(
      regexp_replace(regexp_replace(coalesce(p_body, ''), '\{\{asset:[^}]+\}\}', ' ', 'g'), '[#*_-]', ' ', 'g'),
      '^\s+|\s+$', '', 'g'
    ) as cleaned
  ) t;
$$;

-------------------------------------------------------------------------------
-- 2. Histórias: publish_at livre, duração alvo, narração única
-------------------------------------------------------------------------------
alter table public.stories rename column premiere_at to publish_at;

alter table public.stories
  add column target_minutes int check (target_minutes between 1 and 180),
  add column word_count int not null default 0 check (word_count >= 0),
  add column narration_path text,
  add column narration_seconds int check (narration_seconds >= 0);

comment on column public.stories.publish_at is 'Lançamento (agendado pelo admin, data/hora livres). Visível para leitoras quando status = published e publish_at <= now().';
comment on column public.stories.target_minutes is 'Duração alvo da narração em minutos (geração com IA: ~150 palavras/min). Nulo = história escrita à mão.';
comment on column public.stories.word_count is 'Palavras do texto completo (atualizado por trigger a partir de story_contents).';
comment on column public.stories.narration_path is 'Narração única da história no bucket story-media (<story_id>/...). Só quem tem acesso completo consegue URL assinada.';
comment on column public.stories.narration_seconds is 'Duração da narração em segundos (lida do MP3).';

create index stories_status_publish_idx on public.stories (status, publish_at desc);

-- Texto completo: tabela própria para o RLS esconder o corpo de quem só tem amostra.
create table public.story_contents (
  story_id uuid primary key references public.stories (id) on delete cascade,
  body text not null default '',
  sample text generated always as (public.story_sample_cut(body)) stored,
  updated_at timestamptz not null default now()
);

create trigger story_contents_updated_at before update on public.story_contents
  for each row execute function public.set_updated_at();

-- Mantém stories.word_count em dia (metadado público; o texto não).
create function public.sync_story_word_count()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.stories set word_count = public.count_words(new.body) where id = new.story_id;
  return new;
end;
$$;

create trigger story_contents_word_count after insert or update of body on public.story_contents
  for each row execute function public.sync_story_word_count();

-- Imagens de cena ({{asset:<id>}} no texto) e som ambiente da história.
create table public.story_assets (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  kind public.asset_kind not null,
  path text not null,
  caption text,
  created_at timestamptz not null default now()
);

create index story_assets_story_id_idx on public.story_assets (story_id);

-------------------------------------------------------------------------------
-- 3. Migração dos dados de exemplo: capítulos viram um texto único
--    (marcadores de mídia de capítulo saem; narrações por capítulo não são aproveitadas).
-------------------------------------------------------------------------------
insert into public.story_contents (story_id, body)
select c.story_id,
  string_agg(
    regexp_replace(coalesce(cc.body, ''), '\{\{asset:[0-9a-fA-F-]{36}\}\}', '', 'g'),
    E'\n\n---\n\n' order by c.number
  )
from public.chapters c
left join public.chapter_contents cc on cc.chapter_id = c.id
group by c.story_id;

-- Agenda: o lançamento passa a ser o do capítulo 1 (ou a estreia antiga).
update public.stories s
set publish_at = coalesce(s.publish_at, (select min(c.publish_at) from public.chapters c where c.story_id = s.id));

-------------------------------------------------------------------------------
-- 4. Grátis do mês: janelas escolhidas pelo admin (histórico preservado, sem sobreposição)
-------------------------------------------------------------------------------
create table public.monthly_free_stories (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint monthly_free_stories_window check (ends_at > starts_at),
  -- Uma grátis do mês por vez.
  constraint monthly_free_stories_no_overlap exclude using gist (tstzrange(starts_at, ends_at, '[)') with &&)
);

create index monthly_free_stories_story_id_idx on public.monthly_free_stories (story_id);
create index monthly_free_stories_created_by_idx on public.monthly_free_stories (created_by);

comment on table public.monthly_free_stories is 'Grátis do mês: a história fica completa (texto + áudio) para todas as contas logadas em [starts_at, ends_at).';

-------------------------------------------------------------------------------
-- 5. Saem capítulos, vagas e tier
-------------------------------------------------------------------------------
drop table public.chapter_assets;
drop table public.chapter_contents;

alter table public.reading_progress drop column chapter_id;
drop table public.chapters;

drop function if exists public.can_read_chapter(uuid);
drop function if exists public.story_is_complete(uuid);

drop index if exists public.stories_status_tier_idx;
alter table public.stories drop column tier, drop column total_chapters;
drop type public.story_tier;

alter table public.library_entries drop column via;
drop type public.library_via;

-- Progresso: posição de leitura (0–1 sobre o TEXTO COMPLETO) e de escuta (segundos na narração).
alter table public.reading_progress
  add column audio_seconds numeric(10, 2) not null default 0 check (audio_seconds >= 0);
comment on column public.reading_progress.position is 'Fração lida do texto completo (0–1). Na amostra, a interface converte usando sample_ratio.';
comment on column public.reading_progress.audio_seconds is 'Onde parou na narração (segundos).';

-------------------------------------------------------------------------------
-- 6. Funções de acesso
-------------------------------------------------------------------------------
create function public.story_is_released(p_story uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.stories s
    where s.id = p_story and s.status = 'published' and s.publish_at is not null and s.publish_at <= now()
  );
$$;

create function public.is_free_now(p_story uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.monthly_free_stories f
    where f.story_id = p_story and f.starts_at <= now() and f.ends_at > now()
  );
$$;

-- 'full' | 'sample' | 'none'. Espelho para a interface: lib/access.ts (storyAccess).
create function public.story_access(p_story uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    return 'none';
  end if;
  if public.is_admin() then
    return 'full';
  end if;
  if not public.is_adult() or not public.story_is_released(p_story) then
    return 'none';
  end if;
  if public.has_premium() or public.is_free_now(p_story) then
    return 'full';
  end if;
  return 'sample';
end;
$$;

create function public.can_read_full(p_story uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.story_access(p_story) = 'full';
$$;

-- Amostra para quem enxerga a história (qualquer conta adulta logada; admin vê inclusive rascunho).
-- sample_ratio = fração do texto completo que a amostra cobre (para converter o progresso).
create function public.story_sample(p_story uuid)
returns table (sample text, sample_ratio real)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.story_access(p_story) = 'none' then
    return;
  end if;
  return query
    select c.sample,
      case when public.story_text_weight(c.body) = 0 then 0::real
        else least(1, public.story_text_weight(c.sample)::real / public.story_text_weight(c.body)) end
    from public.story_contents c
    where c.story_id = p_story;
end;
$$;

revoke execute on function public.story_access(uuid), public.can_read_full(uuid), public.story_sample(uuid),
  public.story_is_released(uuid), public.is_free_now(uuid) from anon, public;
grant execute on function public.story_access(uuid), public.can_read_full(uuid), public.story_sample(uuid),
  public.story_is_released(uuid), public.is_free_now(uuid) to authenticated;

-------------------------------------------------------------------------------
-- 7. RLS
-------------------------------------------------------------------------------
-- Leitoras só enxergam histórias lançadas (sem "em breve").
drop policy "stories: read published" on public.stories;
create policy "stories: read released" on public.stories
  for select to authenticated
  using (
    (status = 'published' and publish_at is not null and publish_at <= now() and (select public.is_adult()))
    or (select public.is_admin())
  );

alter table public.story_contents enable row level security;
alter table public.story_assets enable row level security;
alter table public.monthly_free_stories enable row level security;

-- Texto completo: só com acesso completo. A amostra sai por story_sample().
create policy "story_contents: read if full access" on public.story_contents
  for select to authenticated using (public.can_read_full(story_id));
create policy "story_contents: admin write" on public.story_contents
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "story_assets: read if full access" on public.story_assets
  for select to authenticated using (public.can_read_full(story_id));
create policy "story_assets: admin write" on public.story_assets
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Leitoras veem só a janela vigente (o selo "grátis do mês"); admin vê o histórico e as agendadas.
create policy "monthly_free_stories: read current" on public.monthly_free_stories
  for select to authenticated
  using (
    (select public.is_admin())
    or ((select public.is_adult()) and starts_at <= now() and ends_at > now())
  );
create policy "monthly_free_stories: admin write" on public.monthly_free_stories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Biblioteca: salvar é inserir direto (sem vagas), só história visível e só a própria linha.
create policy "library: insert own" on public.library_entries
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (select 1 from public.stories s where s.id = story_id)
  );

-- Progresso: só de história que a pessoa enxerga (amostra ou completa).
drop policy "progress: insert own" on public.reading_progress;
drop policy "progress: update own" on public.reading_progress;
create policy "progress: insert own" on public.reading_progress
  for insert to authenticated
  with check (user_id = (select auth.uid()) and public.story_access(story_id) <> 'none');
create policy "progress: update own" on public.reading_progress
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()) and public.story_access(story_id) <> 'none');

revoke all on public.story_contents, public.story_assets, public.monthly_free_stories from anon;

-------------------------------------------------------------------------------
-- 8. Storage: mídia da história (narração, ambiente, imagens) em <story_id>/<arquivo>
-------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('story-media', 'story-media', false, 104857600,
  array['image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm'])
on conflict (id) do nothing;

create policy "story-media: admin write" on storage.objects
  for all to authenticated
  using (bucket_id = 'story-media' and (select public.is_admin()))
  with check (bucket_id = 'story-media' and (select public.is_admin()));

create function public.can_read_story_media(p_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(p_name, '/', 1);
begin
  if v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  return public.can_read_full(v_folder::uuid);
end;
$$;

revoke execute on function public.can_read_story_media(text) from anon, public;
grant execute on function public.can_read_story_media(text) to authenticated;

-- Sem acesso completo, sem URL assinada: a amostra não tem áudio nem imagem.
create policy "story-media: read if full access" on storage.objects
  for select to authenticated
  using (bucket_id = 'story-media' and public.can_read_story_media(name));

-- O bucket antigo (chapter-media) fica só para o admin (arquivos legados de capítulos).

-------------------------------------------------------------------------------
-- 9. Geração com IA: partes internas do texto (não aparecem para a leitora)
-------------------------------------------------------------------------------
alter type public.generation_step_kind add value if not exists 'part_text';
alter type public.generation_step_kind add value if not exists 'scene_image';
alter table public.generation_steps rename column chapter_number to part_number;
comment on column public.generation_steps.part_number is 'Parte interna do texto (1..n) nos passos part_text; nulo nos demais.';

-- Gerações abertas do modelo antigo (capítulos) não têm como continuar.
update public.generation_jobs set status = 'canceled', error = 'Geração do modelo antigo (capítulos).'
where status in ('running', 'paused', 'failed');

comment on column public.generation_jobs.settings is
  '{ targetMinutes, parts, wordsPerPart, intensity, images, narration, ambient, textModel, castIds: uuid[], narrationOnly?, models: {...} }';

-------------------------------------------------------------------------------
-- 10. Catálogos
-------------------------------------------------------------------------------
create view public.story_catalog
with (security_invoker = on) as
select
  s.id, s.slug, s.title, s.tagline, s.synopsis, s.cover_path, s.cover_alt, s.cover_brief,
  s.status, s.featured, s.publish_at, s.target_minutes, s.word_count, s.narration_seconds,
  (s.narration_path is not null) as has_narration,
  s.created_at, s.updated_at,
  fw.starts_at as free_since,
  fw.ends_at as free_until,
  (fw.starts_at is not null) as is_free_now
from public.stories s
left join lateral (
  select f.starts_at, f.ends_at from public.monthly_free_stories f
  where f.story_id = s.id and f.starts_at <= now() and f.ends_at > now()
  limit 1
) fw on true;

create view public.character_catalog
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
  ) as latest_publish_at
from public.characters c;

revoke all on public.story_catalog, public.character_catalog from anon;
