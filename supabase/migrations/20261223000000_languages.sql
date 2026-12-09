-- Idiomas (dez/2026): pt-BR (original de todo o catálogo hoje), en, es, fr e novos idiomas cadastrados pelo admin.
--
-- MODELO ADITIVO: `stories` / `story_contents` continuam sendo o idioma ORIGINAL (stories.original_language) e nada
-- do que existe muda. Cada tradução vive em tabelas novas por (story_id, language):
--   * story_translations           metadados (título, chamada, sinopse, alt da capa, narração, contagem de palavras,
--                                  `text_ready`, `source_hash`). Legível por quem enxerga a história lançada (como
--                                  `stories`), SEM o corpo.
--   * story_translation_contents   o CORPO traduzido (+ amostra gerada + tempos da narração). Só com acesso completo
--                                  (can_read_full), igual a story_contents. É assim que a leitora grátis descobre que a
--                                  tradução existe e lê título/sinopse sem nunca ver o texto completo.
--   * category/series/character/tag _translations: nome, sinopse, bio etc. Sem tradução, cai no original.
-- Imagens, capa, ambiente, música, acesso (grátis/Premium/mês), séries, categorias e vínculos são COMPARTILHADOS;
-- só texto, amostra, narração e tempos são por idioma.
--
-- Contrato de alinhamento: a tradução tem exatamente os mesmos blocos, na mesma ordem, do original (`##`, `---`,
-- `{{asset:...}}` e parágrafos). Por isso as imagens, o `listen_plan`, o `ambient_plan`, a cena principal etc. (todos
-- por índice de parágrafo, em story_contents) valem em todos os idiomas. A AMOSTRA grátis (~25%) é recalculada por
-- idioma sobre o texto traduzido e usa as imagens/posições do original; imagem íntima, áudio e o corpo seguem só com
-- acesso completo.
--
-- Narração de tradução: story-media/<story_id>/<lang>/narracao-xxxx.mp3. O 1º segmento continua sendo o story_id, então
-- can_read_story_media/readable_story_media (acesso completo) valem sem mudança; com amostra, narração nunca é lida.

-------------------------------------------------------------------------------
-- 0. Busca sem acento (extensão trusted: o dono do banco pode criar)
-------------------------------------------------------------------------------
create extension if not exists unaccent with schema extensions;

-------------------------------------------------------------------------------
-- 1. Idiomas cadastráveis
-------------------------------------------------------------------------------
create table public.languages (
  -- BCP-47 (pt-BR, en, es, fr, it, zh-Hans...). Seguro em caminho de arquivo e em cookie.
  code text primary key check (code ~ '^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$'),
  -- Nome em português (admin) e no próprio idioma (seletor da leitora).
  name text not null check (btrim(name) <> ''),
  native_name text not null check (btrim(native_name) <> ''),
  -- Código enviado ao TTS (xAI/Venice) ao narrar neste idioma.
  tts_language text not null check (btrim(tts_language) <> ''),
  enabled boolean not null default true,
  sort_order int not null default 0,
  -- O idioma padrão (pt-BR) é o do catálogo original: não pode ser desativado, trocado nem removido.
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index languages_single_default_idx on public.languages (is_default) where is_default;

create trigger languages_updated_at before update on public.languages
  for each row execute function public.set_updated_at();

create function public.guard_language()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.is_default then
      raise exception 'default_language_locked' using errcode = '23514';
    end if;
    return old;
  end if;
  if new.code <> old.code then
    raise exception 'language_code_immutable' using errcode = '23514';
  end if;
  if old.is_default and (not new.is_default or not new.enabled) then
    raise exception 'default_language_locked' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger languages_guard before update or delete on public.languages
  for each row execute function public.guard_language();

insert into public.languages (code, name, native_name, tts_language, enabled, sort_order, is_default) values
  ('pt-BR', 'Português (Brasil)', 'Português (Brasil)', 'pt-BR', true, 0, true),
  ('en', 'Inglês', 'English', 'en', true, 10, false),
  ('es', 'Espanhol', 'Español', 'es', true, 20, false),
  ('fr', 'Francês', 'Français', 'fr', true, 30, false);

alter table public.languages enable row level security;

-- Todo mundo lê (inclusive visitante: o seletor aparece na landing e em /maiores); só admin escreve.
create policy "languages: read all" on public.languages
  for select to anon, authenticated using (true);
create policy "languages: admin write" on public.languages
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

revoke insert, update, delete, truncate on public.languages from anon;

comment on table public.languages is 'Idiomas do site (conteúdo e interface). pt-BR é o padrão e não sai. Escrita só admin.';
comment on column public.languages.tts_language is 'Código de idioma enviado ao TTS ao narrar neste idioma (ex.: pt-BR, en).';

-------------------------------------------------------------------------------
-- 2. Idioma original da história e preferência da pessoa
-------------------------------------------------------------------------------
alter table public.stories
  add column original_language text not null default 'pt-BR' references public.languages (code);
create index stories_original_language_idx on public.stories (original_language);
comment on column public.stories.original_language is
  'Idioma do texto em stories/story_contents (o original). As traduções ficam em story_translations.';

alter table public.profiles
  add column locale text references public.languages (code) on delete set null;
create index profiles_locale_idx on public.profiles (locale) where locale is not null;
comment on column public.profiles.locale is 'Idioma escolhido pela pessoa (nulo = ainda não escolheu: vale cookie/Accept-Language).';
-- A pessoa só edita o próprio nome (migration core) e agora o idioma.
grant update (locale) on public.profiles to authenticated;

-- Progresso: `position` (fração do texto) é portável entre idiomas (os blocos são alinhados); `audio_seconds` só vale
-- no idioma da narração em que foi gravado (`audio_language`; nulo = narração do idioma original da história).
alter table public.reading_progress
  add column audio_language text references public.languages (code) on delete set null;
create index reading_progress_audio_language_idx on public.reading_progress (audio_language) where audio_language is not null;
comment on column public.reading_progress.audio_language is
  'Idioma da narração a que audio_seconds se refere (nulo = a do idioma original). Em outro idioma, reconverta pela fração (position).';

-------------------------------------------------------------------------------
-- 3. Traduções de história
-------------------------------------------------------------------------------
-- Metadados (legíveis por quem enxerga a história lançada; sem o corpo).
create table public.story_translations (
  story_id uuid not null references public.stories (id) on delete cascade,
  language text not null references public.languages (code),
  title text not null default '',
  tagline text,
  synopsis text not null default '',
  cover_alt text,
  -- O corpo traduzido existe e não está vazio (mantido por trigger em story_translation_contents). Só com isso a
  -- história é "visível" neste idioma.
  text_ready boolean not null default false,
  word_count int not null default 0 check (word_count >= 0),
  -- Narração neste idioma (story-media/<story_id>/<lang>/narracao-xxxx.mp3); URL só assinada com acesso completo.
  narration_path text,
  narration_seconds int check (narration_seconds >= 0),
  -- md5(story_contents.body) do original quando a tradução foi feita: se mudar, a tradução está desatualizada.
  source_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (story_id, language)
);

create index story_translations_language_idx on public.story_translations (language);

create trigger story_translations_updated_at before update on public.story_translations
  for each row execute function public.set_updated_at();

-- Não se traduz para o idioma original.
create function public.guard_story_translation_language()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (select 1 from public.stories s where s.id = new.story_id and s.original_language = new.language) then
    raise exception 'translation_into_original_language' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger story_translations_guard before insert or update of story_id, language on public.story_translations
  for each row execute function public.guard_story_translation_language();

create function public.guard_story_original_language()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.original_language <> old.original_language
     and exists (select 1 from public.story_translations t where t.story_id = new.id and t.language = new.original_language) then
    raise exception 'translation_into_original_language' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger stories_original_language_guard before update of original_language on public.stories
  for each row execute function public.guard_story_original_language();

-- Corpo traduzido (só com acesso completo), amostra por idioma (coluna gerada, como story_contents.sample) e tempos
-- (segundos em que cada parágrafo começa na narração DESTE idioma; mesma forma de listen_plan.paragraphSeconds).
create table public.story_translation_contents (
  story_id uuid not null,
  language text not null,
  body text not null default '',
  sample text generated always as (public.story_sample_cut(body)) stored,
  paragraph_seconds jsonb,
  updated_at timestamptz not null default now(),
  primary key (story_id, language),
  foreign key (story_id, language) references public.story_translations (story_id, language) on delete cascade
);

create trigger story_translation_contents_updated_at before update on public.story_translation_contents
  for each row execute function public.set_updated_at();

-- Mantém text_ready e word_count de story_translations em dia (metadado; o texto não).
create function public.sync_story_translation_text()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    update public.story_translations
    set text_ready = false, word_count = 0
    where story_id = old.story_id and language = old.language;
    return old;
  end if;
  update public.story_translations
  set text_ready = btrim(new.body) <> '', word_count = public.count_words(new.body)
  where story_id = new.story_id and language = new.language;
  return new;
end;
$$;

create trigger story_translation_contents_sync after insert or update of body or delete on public.story_translation_contents
  for each row execute function public.sync_story_translation_text();

comment on table public.story_translations is
  'Metadados da tradução de uma história (sem o corpo). text_ready = o corpo existe; é o que torna a história visível no idioma.';
comment on table public.story_translation_contents is
  'Corpo traduzido (RLS: só can_read_full), amostra gerada por idioma e tempos da narração. Mesmos blocos do original, na mesma ordem.';
comment on column public.story_translations.source_hash is 'md5(story_contents.body) do original no momento da tradução (desatualizada se mudar).';

-------------------------------------------------------------------------------
-- 4. Traduções de taxonomia (sem tradução, cai no original)
-------------------------------------------------------------------------------
create table public.category_translations (
  category_id uuid not null references public.categories (id) on delete cascade,
  language text not null references public.languages (code),
  name text not null default '',
  description text not null default '',
  cover_alt text,
  updated_at timestamptz not null default now(),
  primary key (category_id, language)
);
create index category_translations_language_idx on public.category_translations (language);

create table public.series_translations (
  series_id uuid not null references public.series (id) on delete cascade,
  language text not null references public.languages (code),
  title text not null default '',
  synopsis text not null default '',
  cover_alt text,
  updated_at timestamptz not null default now(),
  primary key (series_id, language)
);
create index series_translations_language_idx on public.series_translations (language);

create table public.character_translations (
  character_id uuid not null references public.characters (id) on delete cascade,
  language text not null references public.languages (code),
  -- Nome só quando a pessoa quiser adaptar (nulo/vazio = o do original).
  name text,
  bio text not null default '',
  avatar_alt text,
  updated_at timestamptz not null default now(),
  primary key (character_id, language)
);
create index character_translations_language_idx on public.character_translations (language);

create table public.tag_translations (
  tag_id uuid not null references public.tags (id) on delete cascade,
  language text not null references public.languages (code),
  name text not null default '',
  updated_at timestamptz not null default now(),
  primary key (tag_id, language)
);
create index tag_translations_language_idx on public.tag_translations (language);

create trigger category_translations_updated_at before update on public.category_translations
  for each row execute function public.set_updated_at();
create trigger series_translations_updated_at before update on public.series_translations
  for each row execute function public.set_updated_at();
create trigger character_translations_updated_at before update on public.character_translations
  for each row execute function public.set_updated_at();
create trigger tag_translations_updated_at before update on public.tag_translations
  for each row execute function public.set_updated_at();

-------------------------------------------------------------------------------
-- 5. RLS das traduções
-------------------------------------------------------------------------------
alter table public.story_translations enable row level security;
alter table public.story_translation_contents enable row level security;
alter table public.category_translations enable row level security;
alter table public.series_translations enable row level security;
alter table public.character_translations enable row level security;
alter table public.tag_translations enable row level security;

-- Metadados: quem enxerga a história lançada (adulto logado) e só de idioma ativo; admin vê tudo.
create policy "story_translations: read released" on public.story_translations
  for select to authenticated
  using (
    (select public.is_admin())
    or (
      (select public.is_adult())
      and public.story_is_released(story_id)
      and exists (select 1 from public.languages l where l.code = language and l.enabled)
    )
  );
create policy "story_translations: admin write" on public.story_translations
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Corpo: só com acesso completo (a amostra sai por story_sample(story, lang)).
create policy "story_translation_contents: read if full access" on public.story_translation_contents
  for select to authenticated using (public.can_read_full(story_id));
create policy "story_translation_contents: admin write" on public.story_translation_contents
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Taxonomia: a tradução é visível quando o original é (o RLS da tabela pai vale dentro do exists).
create policy "category_translations: read visible" on public.category_translations
  for select to authenticated
  using (
    (select public.is_admin())
    or ((select public.is_adult()) and exists (select 1 from public.categories c where c.id = category_id and c.published))
  );
create policy "category_translations: admin write" on public.category_translations
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "series_translations: read visible" on public.series_translations
  for select to authenticated
  using (
    (select public.is_admin())
    or ((select public.is_adult()) and exists (select 1 from public.series s where s.id = series_id and s.published))
  );
create policy "series_translations: admin write" on public.series_translations
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "character_translations: read visible" on public.character_translations
  for select to authenticated
  using (exists (select 1 from public.characters c where c.id = character_id));
create policy "character_translations: admin write" on public.character_translations
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "tag_translations: read" on public.tag_translations
  for select to authenticated using (true);
create policy "tag_translations: admin write" on public.tag_translations
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Visitantes sem login não enxergam nada de conteúdo.
revoke all on public.story_translations, public.story_translation_contents, public.category_translations,
  public.series_translations, public.character_translations, public.tag_translations from anon;

-------------------------------------------------------------------------------
-- 6. Funções de acesso por idioma (p_lang nulo = idioma original; chamadas antigas continuam valendo)
-------------------------------------------------------------------------------
-- O que vale como "texto" da história no idioma pedido (interna, sem grant): a tradução se ela existe e tem texto; se
-- não (ou se p_lang é o original/nulo), o original. Quem decide o acesso é quem chama (story_access).
create function public.story_lang_text(p_story uuid, p_lang text)
returns table (language text, body text, sample text)
language sql
stable
security definer
set search_path = ''
as $$
  select t.language, t.body, t.sample
  from public.story_translation_contents t
  join public.stories s on s.id = t.story_id
  where t.story_id = p_story and p_lang is not null and t.language = p_lang
    and p_lang <> s.original_language and btrim(t.body) <> ''
  union all
  select s.original_language, c.body, c.sample
  from public.story_contents c
  join public.stories s on s.id = c.story_id
  where c.story_id = p_story
    and not exists (
      select 1 from public.story_translation_contents t
      where t.story_id = p_story and p_lang is not null and t.language = p_lang
        and p_lang <> s.original_language and btrim(t.body) <> ''
    );
$$;

revoke execute on function public.story_lang_text(uuid, text) from public, anon, authenticated;

-- A história tem texto neste idioma? (original nele, ou tradução pronta). p_lang nulo = sim. Invoker: o RLS vale.
create function public.story_in_language(p_story uuid, p_lang text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select p_lang is null
    or exists (select 1 from public.stories s where s.id = p_story and s.original_language = p_lang)
    or exists (select 1 from public.story_translations t where t.story_id = p_story and t.language = p_lang and t.text_ready);
$$;

revoke execute on function public.story_in_language(uuid, text) from public, anon;
grant execute on function public.story_in_language(uuid, text) to authenticated;

-- Amostra por idioma. Troca a assinatura (1 arg -> 2 args com default): quem chamava com 1 argumento continua valendo.
drop function public.story_sample(uuid);
create function public.story_sample(p_story uuid, p_lang text default null)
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
    select x.sample,
      (case when public.story_text_weight(x.body) = 0 then 0
        else least(1.0, public.story_text_weight(x.sample)::numeric / public.story_text_weight(x.body)) end)::real
    from public.story_lang_text(p_story, p_lang) x;
end;
$$;

comment on function public.story_sample(uuid, text) is
  'Amostra (~25%) no idioma p_lang (nulo ou sem tradução pronta = original) e a fração do texto completo que ela cobre.';

revoke execute on function public.story_sample(uuid, text) from anon, public;
grant execute on function public.story_sample(uuid, text) to authenticated;

drop function public.story_sample_ratios(uuid[]);
create function public.story_sample_ratios(p_stories uuid[], p_lang text default null)
returns table (story_id uuid, sample_ratio real)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id,
    (case when public.story_text_weight(x.body) = 0 then 0
      else least(1.0, public.story_text_weight(x.sample)::numeric / public.story_text_weight(x.body)) end)::real
  from (select distinct i from unnest(p_stories) as i) as u(id)
  cross join lateral public.story_lang_text(u.id, p_lang) x
  where cardinality(p_stories) <= 500
    and public.story_access(u.id) <> 'none';
$$;

comment on function public.story_sample_ratios(uuid[], text) is
  'Fração (0–1) do texto completo coberta pela amostra no idioma p_lang, para várias histórias (espelho de story_sample().sample_ratio).';

revoke execute on function public.story_sample_ratios(uuid[], text) from anon, public;
grant execute on function public.story_sample_ratios(uuid[], text) to authenticated;

-- Imagens da história e o parágrafo que ilustram: do ORIGINAL (marcadores e listen_plan); só "cai na amostra" muda:
-- usa quantos parágrafos tem a amostra do idioma (blocos alinhados 1:1 com o original).
drop function public.story_inline_images(uuid);
drop function public.readable_story_media(text[]);
drop function public.story_images_layout(uuid);

create function public.story_images_layout(p_story uuid, p_lang text default null)
returns table (asset_id uuid, source text, paragraph int, intimate boolean, path text, in_sample boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with c as (
    select sc.body, sc.listen_plan,
      public.story_text_paragraph_count(sc.body) as total,
      public.story_text_paragraph_count((select x.sample from public.story_lang_text(p_story, p_lang) x limit 1)) as sample_n
    from public.story_contents sc
    where sc.story_id = p_story
  ),
  in_text as (
    select a.id as asset_id, 'text'::text as source,
      greatest(0, least(c.total - 1, m.after_paragraph)) as paragraph,
      a.kind = 'intimate_image' as intimate, a.path
    from c
    cross join lateral public.story_asset_paragraphs(c.body) m
    join public.story_assets a on a.id = m.asset_id and a.story_id = p_story and a.kind in ('image', 'intimate_image')
  ),
  listen as (
    select a.id as asset_id, 'listen'::text as source,
      greatest(0, least(c.total - 1, (e->>'paragraph')::numeric::int)) as paragraph,
      coalesce(e->>'intimate', 'false') = 'true' as intimate, a.path
    from c
    cross join lateral jsonb_array_elements(
      case when jsonb_typeof(c.listen_plan->'images') = 'array' then c.listen_plan->'images' else '[]'::jsonb end
    ) e
    join public.story_assets a
      on a.story_id = p_story and a.kind = 'listen_image'
     and (e->>'assetId') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     and a.id = (e->>'assetId')::uuid
    where jsonb_typeof(e->'paragraph') = 'number'
  )
  select x.asset_id, x.source, x.paragraph, x.intimate, x.path, x.paragraph < c.sample_n as in_sample
  from (select * from in_text union all select * from listen) x
  cross join c
  where c.total > 0;
$$;

comment on function public.story_images_layout(uuid, text) is
  'Interna (sem grant): imagens da história (texto e modo ouvir) com o parágrafo que ilustram, se são íntimas e se caem na amostra grátis do idioma p_lang.';

revoke execute on function public.story_images_layout(uuid, text) from public, anon, authenticated;

-- Arquivo de story-media: quem pode ler. A policy do Storage chama com 1 argumento (idioma original); o servidor passa o
-- idioma ao assinar. Narração de tradução (<story_id>/<lang>/...) cai na mesma regra: acesso completo lê, amostra não.
drop policy "story-media: read if full access" on storage.objects;
drop function public.can_read_story_media(text);

create function public.can_read_story_media(p_name text, p_lang text default null)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text := split_part(p_name, '/', 1);
  v_access text;
begin
  if v_folder !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_access := public.story_access(v_folder::uuid);
  if v_access = 'full' then
    return true;
  end if;
  if v_access <> 'sample' then
    return false;
  end if;
  -- Amostra: só imagem comum (não íntima) cujo parágrafo está dentro da amostra do idioma. Áudio, íntimas e o resto: não.
  return exists (
    select 1 from public.story_images_layout(v_folder::uuid, p_lang) l
    where l.path = p_name and not l.intimate and l.in_sample
  );
end;
$$;

comment on function public.can_read_story_media(text, text) is
  'Arquivo <story_id>/... do bucket story-media: acesso completo lê tudo; amostra lê só imagem comum (não íntima) dentro da amostra do idioma p_lang; o resto, nada.';

revoke execute on function public.can_read_story_media(text, text) from anon, public;
grant execute on function public.can_read_story_media(text, text) to authenticated;

create policy "story-media: read if full access" on storage.objects
  for select to authenticated
  using (bucket_id = 'story-media' and public.can_read_story_media(name));

create function public.readable_story_media(p_paths text[], p_lang text default null)
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_folder text;
  v_access text;
begin
  for v_folder in
    select distinct split_part(p, '/', 1) from unnest(p_paths) p
    where split_part(p, '/', 1) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  loop
    v_access := public.story_access(v_folder::uuid);
    if v_access = 'full' then
      return query select distinct p from unnest(p_paths) p where split_part(p, '/', 1) = v_folder;
    elsif v_access = 'sample' then
      return query
        select distinct p from unnest(p_paths) p
        where split_part(p, '/', 1) = v_folder
          and exists (
            select 1 from public.story_images_layout(v_folder::uuid, p_lang) l
            where l.path = p and not l.intimate and l.in_sample
          );
    end if;
  end loop;
end;
$$;

comment on function public.readable_story_media(text[], text) is
  'Dos caminhos dados, os que a pessoa logada pode ler (mesma regra de can_read_story_media, com a amostra do idioma p_lang).';

revoke execute on function public.readable_story_media(text[], text) from public, anon;
grant execute on function public.readable_story_media(text[], text) to authenticated;

create function public.story_inline_images(p_story uuid, p_lang text default null)
returns table (asset_id uuid, source text, paragraph int, intimate boolean, path text, locked boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_access text := public.story_access(p_story);
begin
  if v_access = 'full' then
    return query
      select l.asset_id, l.source, l.paragraph, l.intimate, l.path, false
      from public.story_images_layout(p_story, p_lang) l
      order by l.paragraph, l.source desc, l.asset_id;
  elsif v_access = 'sample' then
    return query
      select l.asset_id, l.source, l.paragraph, l.intimate,
        case when l.intimate then null else l.path end,
        l.intimate
      from public.story_images_layout(p_story, p_lang) l
      where l.in_sample
      order by l.paragraph, l.source desc, l.asset_id;
  end if;
end;
$$;

comment on function public.story_inline_images(uuid, text) is
  'Imagens no meio do texto para a pessoa logada: completo = todas com o arquivo; amostra (do idioma p_lang) = só dentro dela, íntimas sem arquivo (locked).';

revoke execute on function public.story_inline_images(uuid, text) from public, anon;
grant execute on function public.story_inline_images(uuid, text) to authenticated;

-------------------------------------------------------------------------------
-- 7. Catálogo: idioma original e idiomas com texto pronto
-------------------------------------------------------------------------------
-- Colunas novas no fim (create or replace). `translated_languages` = traduções com texto pronto (o RLS de
-- story_translations esconde idioma desativado de quem lê); o original é `original_language`.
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
  ) as translated_languages
from public.stories s
left join lateral (
  select f.starts_at, f.ends_at from public.monthly_free_stories f
  where f.story_id = s.id and f.starts_at <= now() and f.ends_at > now()
  limit 1
) fw on true;

comment on column public.story_catalog.original_language is 'Idioma do texto original da história.';
comment on column public.story_catalog.translated_languages is 'Idiomas das traduções com texto pronto (sem o original).';

revoke all on public.story_catalog from anon;

-------------------------------------------------------------------------------
-- 8. Contagens de histórias lançadas POR IDIOMA (vitrines só mostram o que existe no idioma)
-------------------------------------------------------------------------------
-- Mesmas contas das views character_catalog/category_catalog/series_catalog, filtradas por story_in_language.
-- p_lang nulo = sem filtro de idioma. Invoker: o RLS de quem consulta vale (e a visibilidade é explícita).
create function public.character_story_counts(p_lang text default null)
returns table (character_id uuid, published_stories int, protagonist_stories int)
language sql
stable
set search_path = ''
as $$
  select c.id,
    (
      select count(distinct s.id)::int
      from public.stories s
      where s.status = 'published' and s.publish_at <= now() and public.story_in_language(s.id, p_lang)
        and s.id in (
          select sc.story_id from public.story_characters sc where sc.character_id = c.id
          union
          select sc.story_id
          from public.story_characters sc
          join public.character_members m on m.couple_id = sc.character_id
          where m.member_id = c.id
        )
    ),
    (
      select count(distinct s.id)::int
      from public.stories s
      where s.status = 'published' and s.publish_at <= now() and public.story_in_language(s.id, p_lang)
        and s.id in (
          select sc.story_id from public.story_characters sc
          where sc.character_id = c.id and sc.role = 'protagonist'
          union
          select sc.story_id
          from public.story_characters sc
          join public.character_members m on m.couple_id = sc.character_id
          where m.member_id = c.id and sc.role = 'protagonist'
        )
    )
  from public.characters c;
$$;

create function public.category_story_counts(p_lang text default null)
returns table (category_id uuid, published_stories int)
language sql
stable
set search_path = ''
as $$
  select c.id,
    (
      select count(distinct s.id)::int
      from public.story_categories sc
      join public.stories s on s.id = sc.story_id
      where sc.category_id = c.id
        and s.status = 'published' and s.publish_at is not null and s.publish_at <= now()
        and public.story_in_language(s.id, p_lang)
    )
  from public.categories c;
$$;

create function public.series_story_counts(p_lang text default null)
returns table (series_id uuid, published_stories int)
language sql
stable
set search_path = ''
as $$
  select s.id,
    (
      select count(distinct st.id)::int
      from public.series_stories ss
      join public.stories st on st.id = ss.story_id
      where ss.series_id = s.id
        and st.status = 'published' and st.publish_at is not null and st.publish_at <= now()
        and public.story_in_language(st.id, p_lang)
    )
  from public.series s;
$$;

revoke execute on function public.character_story_counts(text), public.category_story_counts(text),
  public.series_story_counts(text) from public, anon;
grant execute on function public.character_story_counts(text), public.category_story_counts(text),
  public.series_story_counts(text) to authenticated;

-------------------------------------------------------------------------------
-- 9. Geração com IA (Fase 2): o idioma entra em generation_jobs.settings
-------------------------------------------------------------------------------
comment on column public.generation_jobs.settings is
  '{ targetMinutes, parts, wordsPerPart, intensity, images, narration, ambient, textModel, castIds: uuid[], narrationOnly?, language?, translateTo?: string[], models: {...} }';
