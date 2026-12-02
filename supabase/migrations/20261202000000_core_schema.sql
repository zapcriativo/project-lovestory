-- Entrelinhas — schema principal
-- Regras de acesso ficam no banco (RLS + funções) para que o texto de um capítulo
-- nunca saia do Postgres para quem não pode lê-lo.

-------------------------------------------------------------------------------
-- Tipos
-------------------------------------------------------------------------------
create type public.user_role as enum ('reader', 'admin');
create type public.age_verification_status as enum ('pending', 'self_declared', 'verified', 'rejected');
create type public.story_tier as enum ('free', 'premium');
create type public.story_status as enum ('draft', 'published');
create type public.tag_kind as enum ('representation', 'style', 'intensity');
create type public.asset_kind as enum ('image', 'audio');
create type public.subscription_status as enum ('active', 'canceled', 'past_due', 'expired');
-- Como a novelinha entrou na biblioteca: ocupando uma vaga grátis ou pela assinatura.
create type public.library_via as enum ('free_slot', 'premium');

-------------------------------------------------------------------------------
-- Utilitário updated_at
-------------------------------------------------------------------------------
create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-------------------------------------------------------------------------------
-- Perfis
-------------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  birth_date date,
  adult_confirmed_at timestamptz,
  terms_accepted_at timestamptz,
  age_verification_status public.age_verification_status not null default 'pending',
  role public.user_role not null default 'reader',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

-- Cria o perfil no cadastro. Hoje a idade é autodeclarada (data de nascimento + aceite);
-- quando entrar um provedor de verificação, ele passa o status para 'verified'.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_birth date;
  v_terms boolean;
begin
  v_birth := nullif(new.raw_user_meta_data ->> 'birth_date', '')::date;
  v_terms := coalesce((new.raw_user_meta_data ->> 'terms_accepted')::boolean, false);

  if v_birth is null or v_birth > (current_date - interval '18 years')::date then
    raise exception 'underage_or_missing_birth_date' using errcode = 'P0001';
  end if;
  if not v_terms then
    raise exception 'terms_not_accepted' using errcode = 'P0001';
  end if;

  insert into public.profiles (id, display_name, birth_date, adult_confirmed_at, terms_accepted_at, age_verification_status)
  values (
    new.id,
    nullif(new.raw_user_meta_data ->> 'display_name', ''),
    v_birth,
    now(),
    now(),
    'self_declared'
  );
  return new;
end;
$$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-------------------------------------------------------------------------------
-- Catálogo
-------------------------------------------------------------------------------
create table public.tags (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  kind public.tag_kind not null,
  sort_order int not null default 0
);

create table public.stories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null,
  tagline text,
  synopsis text not null default '',
  cover_path text,
  cover_alt text,
  cover_brief text,
  tier public.story_tier not null default 'free',
  status public.story_status not null default 'draft',
  featured boolean not null default false,
  premiere_at timestamptz,
  total_chapters int not null default 6 check (total_chapters between 1 and 100),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index stories_status_tier_idx on public.stories (status, tier);

create trigger stories_updated_at before update on public.stories
  for each row execute function public.set_updated_at();

create table public.story_tags (
  story_id uuid not null references public.stories (id) on delete cascade,
  tag_id uuid not null references public.tags (id) on delete cascade,
  primary key (story_id, tag_id)
);

create index story_tags_tag_id_idx on public.story_tags (tag_id);

create table public.chapters (
  id uuid primary key default gen_random_uuid(),
  story_id uuid not null references public.stories (id) on delete cascade,
  number int not null check (number >= 1),
  title text not null,
  publish_at timestamptz,
  word_count int not null default 0,
  narration_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (story_id, number)
);

create index chapters_story_publish_idx on public.chapters (story_id, publish_at);

create trigger chapters_updated_at before update on public.chapters
  for each row execute function public.set_updated_at();

-- Texto separado dos metadados: a lista de capítulos é visível, o corpo só para quem pode ler.
create table public.chapter_contents (
  chapter_id uuid primary key references public.chapters (id) on delete cascade,
  body text not null default '',
  updated_at timestamptz not null default now()
);

create trigger chapter_contents_updated_at before update on public.chapter_contents
  for each row execute function public.set_updated_at();

-- Imagens e áudios de cena, referenciados no texto como {{asset:<id>}}.
create table public.chapter_assets (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid not null references public.chapters (id) on delete cascade,
  kind public.asset_kind not null,
  path text not null,
  caption text,
  created_at timestamptz not null default now()
);

create index chapter_assets_chapter_id_idx on public.chapter_assets (chapter_id);

-------------------------------------------------------------------------------
-- Leitura
-------------------------------------------------------------------------------
create table public.library_entries (
  user_id uuid not null references public.profiles (id) on delete cascade,
  story_id uuid not null references public.stories (id) on delete cascade,
  via public.library_via not null,
  followed_at timestamptz not null default now(),
  primary key (user_id, story_id)
);

create index library_entries_story_id_idx on public.library_entries (story_id);

-- Uma linha por novelinha: último capítulo aberto e posição dentro dele (0–1).
create table public.reading_progress (
  user_id uuid not null references public.profiles (id) on delete cascade,
  story_id uuid not null references public.stories (id) on delete cascade,
  chapter_id uuid not null references public.chapters (id) on delete cascade,
  position numeric(5, 4) not null default 0 check (position between 0 and 1),
  updated_at timestamptz not null default now(),
  primary key (user_id, story_id)
);

create index reading_progress_story_id_idx on public.reading_progress (story_id);
create index reading_progress_chapter_id_idx on public.reading_progress (chapter_id);
create index reading_progress_user_updated_idx on public.reading_progress (user_id, updated_at desc);

-------------------------------------------------------------------------------
-- Assinatura (escrita só pelo servidor, com service role, a partir do provedor de pagamento)
-------------------------------------------------------------------------------
create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles (id) on delete cascade,
  provider text not null,
  provider_ref text,
  status public.subscription_status not null,
  current_period_end timestamptz not null,
  cancel_at_period_end boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger subscriptions_updated_at before update on public.subscriptions
  for each row execute function public.set_updated_at();

-------------------------------------------------------------------------------
-- Funções de acesso (usam auth.uid(); security definer para não depender de RLS em cascata)
-------------------------------------------------------------------------------
create function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;

create function public.is_adult()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid())
      and p.adult_confirmed_at is not null
      and p.age_verification_status in ('self_declared', 'verified')
  );
$$;

create function public.has_premium()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Cancelada continua valendo até o fim do período pago.
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid())
      and s.status in ('active', 'canceled', 'past_due')
      and s.current_period_end > now()
  );
$$;

create function public.story_is_complete(p_story uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.stories s
    join public.chapters c on c.story_id = s.id and c.number = s.total_chapters
    where s.id = p_story and c.publish_at is not null and c.publish_at <= now()
  );
$$;

-- Vagas grátis ocupadas: novelinhas seguidas por vaga cujo último capítulo ainda não saiu.
create function public.free_slots_used()
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::int
  from public.library_entries le
  join public.stories s on s.id = le.story_id
  where le.user_id = (select auth.uid())
    and le.via = 'free_slot'
    and s.tier = 'free'
    and not public.story_is_complete(s.id);
$$;

create function public.can_read_chapter(p_chapter uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_number int;
  v_publish_at timestamptz;
  v_story uuid;
  v_tier public.story_tier;
  v_status public.story_status;
begin
  if v_uid is null then
    return false;
  end if;
  if public.is_admin() then
    return true;
  end if;
  if not public.is_adult() then
    return false;
  end if;

  select c.number, c.publish_at, s.id, s.tier, s.status
    into v_number, v_publish_at, v_story, v_tier, v_status
  from public.chapters c
  join public.stories s on s.id = c.story_id
  where c.id = p_chapter;

  if not found or v_status <> 'published' or v_publish_at is null or v_publish_at > now() then
    return false;
  end if;

  -- Capítulo 1 é leitura livre para qualquer pessoa com conta.
  if v_number = 1 then
    return true;
  end if;

  if public.has_premium() then
    return true;
  end if;

  if v_tier = 'free' then
    -- Temporada grátis completa fica aberta; em publicação exige vaga.
    return public.story_is_complete(v_story)
      or exists (
        select 1 from public.library_entries le
        where le.user_id = v_uid and le.story_id = v_story and le.via = 'free_slot'
      );
  end if;

  return false;
end;
$$;

-- Seguir uma novelinha. Sem Premium, novelinha grátis em publicação ocupa uma das 2 vagas.
-- Retorna o "via" com que ficou registrada.
create function public.follow_story(p_story uuid)
returns public.library_via
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_tier public.story_tier;
  v_status public.story_status;
  v_existing public.library_via;
  v_via public.library_via;
  v_premium boolean;
begin
  if v_uid is null or not public.is_adult() then
    raise exception 'not_allowed' using errcode = 'P0001';
  end if;

  select s.tier, s.status into v_tier, v_status from public.stories s where s.id = p_story;
  if not found or v_status <> 'published' then
    raise exception 'story_not_found' using errcode = 'P0001';
  end if;

  -- Serializa por pessoa para duas abas não furarem o limite de vagas.
  perform pg_advisory_xact_lock(hashtextextended(v_uid::text, 0));

  select le.via into v_existing from public.library_entries le
  where le.user_id = v_uid and le.story_id = p_story;

  v_premium := public.has_premium();

  if v_tier = 'free' and not v_premium and not public.story_is_complete(p_story) then
    if v_existing = 'free_slot' then
      return v_existing;
    end if;
    if public.free_slots_used() >= 2 then
      raise exception 'free_slots_full' using errcode = 'P0001';
    end if;
    v_via := 'free_slot';
  elsif v_existing is not null then
    return v_existing;
  elsif v_tier = 'free' then
    v_via := case when v_premium then 'premium' else 'free_slot' end;
  else
    -- Premium sem assinatura: fica salva na biblioteca, com cadeado.
    v_via := 'premium';
  end if;

  insert into public.library_entries (user_id, story_id, via)
  values (v_uid, p_story, v_via)
  on conflict (user_id, story_id) do update set via = excluded.via;

  return v_via;
end;
$$;

revoke execute on function public.follow_story(uuid) from anon, public;
grant execute on function public.follow_story(uuid) to authenticated;

-------------------------------------------------------------------------------
-- Catálogo com contagens calculadas
-------------------------------------------------------------------------------
create view public.story_catalog
with (security_invoker = on) as
select
  s.*,
  (select count(*)::int from public.chapters c
    where c.story_id = s.id and c.publish_at is not null and c.publish_at <= now()) as published_chapters,
  (select min(c.publish_at) from public.chapters c
    where c.story_id = s.id and c.publish_at > now()) as next_publish_at,
  public.story_is_complete(s.id) as is_complete
from public.stories s;

-------------------------------------------------------------------------------
-- RLS
-------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.tags enable row level security;
alter table public.stories enable row level security;
alter table public.story_tags enable row level security;
alter table public.chapters enable row level security;
alter table public.chapter_contents enable row level security;
alter table public.chapter_assets enable row level security;
alter table public.library_entries enable row level security;
alter table public.reading_progress enable row level security;
alter table public.subscriptions enable row level security;

-- Perfis: cada pessoa vê o próprio; só o nome é editável por ela.
create policy "profiles: read own" on public.profiles
  for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
create policy "profiles: update own" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
revoke update on public.profiles from authenticated;
grant update (display_name) on public.profiles to authenticated;

-- Catálogo: adultos logados veem o que está publicado; admin vê e edita tudo.
create policy "tags: read" on public.tags
  for select to authenticated using (true);
create policy "tags: admin write" on public.tags
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "stories: read published" on public.stories
  for select to authenticated
  using ((status = 'published' and (select public.is_adult())) or (select public.is_admin()));
create policy "stories: admin write" on public.stories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "story_tags: read" on public.story_tags
  for select to authenticated using (true);
create policy "story_tags: admin write" on public.story_tags
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Metadados de capítulo (título, data) aparecem mesmo antes de publicar: "Em breve".
create policy "chapters: read" on public.chapters
  for select to authenticated
  using (
    (select public.is_admin())
    or ((select public.is_adult()) and exists (
      select 1 from public.stories s where s.id = story_id and s.status = 'published'
    ))
  );
create policy "chapters: admin write" on public.chapters
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "chapter_contents: read if allowed" on public.chapter_contents
  for select to authenticated using (public.can_read_chapter(chapter_id));
create policy "chapter_contents: admin write" on public.chapter_contents
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "chapter_assets: read if allowed" on public.chapter_assets
  for select to authenticated using (public.can_read_chapter(chapter_id));
create policy "chapter_assets: admin write" on public.chapter_assets
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Biblioteca: entra só por follow_story(); a pessoa pode ler e remover as suas.
create policy "library: read own" on public.library_entries
  for select to authenticated using (user_id = (select auth.uid()));
create policy "library: delete own" on public.library_entries
  for delete to authenticated using (user_id = (select auth.uid()));

create policy "progress: read own" on public.reading_progress
  for select to authenticated using (user_id = (select auth.uid()));
create policy "progress: insert own" on public.reading_progress
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "progress: update own" on public.reading_progress
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy "subscriptions: read own" on public.subscriptions
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));

-------------------------------------------------------------------------------
-- Storage
-------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('covers', 'covers', true, 10485760, array['image/png', 'image/jpeg', 'image/webp']),
  ('chapter-media', 'chapter-media', false, 52428800,
    array['image/png', 'image/jpeg', 'image/webp', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/ogg', 'audio/wav', 'audio/webm'])
on conflict (id) do nothing;

create policy "covers: admin write" on storage.objects
  for all to authenticated
  using (bucket_id = 'covers' and (select public.is_admin()))
  with check (bucket_id = 'covers' and (select public.is_admin()));

create policy "chapter-media: admin write" on storage.objects
  for all to authenticated
  using (bucket_id = 'chapter-media' and (select public.is_admin()))
  with check (bucket_id = 'chapter-media' and (select public.is_admin()));

-- Arquivos ficam em <chapter_id>/<arquivo>; leitura segue a mesma regra do texto.
create function public.can_read_media(p_name text)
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
  return public.can_read_chapter(v_folder::uuid);
end;
$$;

create policy "chapter-media: read if allowed" on storage.objects
  for select to authenticated
  using (bucket_id = 'chapter-media' and public.can_read_media(name));
