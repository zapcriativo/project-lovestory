-- Personagens como eixo do catálogo: uma personagem tem várias novelinhas, tem origem (país),
-- pode ser casal (círculo próprio, com membros que também existem sozinhos) e uma novelinha
-- pode reunir personagens de sagas diferentes (crossover). Acesso por novelinha não muda.

create type public.character_kind as enum ('individual', 'couple');

-------------------------------------------------------------------------------
-- Tabelas
-------------------------------------------------------------------------------
create table public.characters (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) > 0),
  kind public.character_kind not null default 'individual',
  -- ISO 3166-1 alfa-2 (BR, US, FR...). Casal não tem origem própria: herda a dos membros.
  origin_country text check (origin_country ~ '^[A-Z]{2}$'),
  -- Sempre adulta. Casal não tem idade própria.
  age int check (age >= 18),
  -- Texto para leitoras (pt-BR).
  bio text not null default '',
  -- Personalidade/história para a IA manter a continuidade.
  personality text not null default '',
  -- Aparência em inglês, para ilustrações consistentes.
  visual text not null default '',
  avatar_path text,
  avatar_alt text,
  status public.story_status not null default 'draft',
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint characters_couple_has_no_own_origin check (kind = 'individual' or (origin_country is null and age is null)),
  constraint characters_individual_has_age check (kind = 'couple' or age is not null)
);

create index characters_status_sort_idx on public.characters (status, sort_order);

create trigger characters_updated_at before update on public.characters
  for each row execute function public.set_updated_at();

create table public.character_members (
  couple_id uuid not null references public.characters (id) on delete cascade,
  member_id uuid not null references public.characters (id) on delete cascade,
  primary key (couple_id, member_id),
  check (couple_id <> member_id)
);

create index character_members_member_id_idx on public.character_members (member_id);

-- Casal só aceita membros individuais; e quem tem vínculos não pode mudar de tipo.
create function public.validate_character_member()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_couple public.character_kind;
  v_member public.character_kind;
begin
  select kind into v_couple from public.characters where id = new.couple_id;
  select kind into v_member from public.characters where id = new.member_id;
  if v_couple is distinct from 'couple' then
    raise exception 'character_members: couple_id deve ser uma personagem do tipo casal' using errcode = '23514';
  end if;
  if v_member is distinct from 'individual' then
    raise exception 'character_members: member_id deve ser uma personagem individual' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger character_members_validate before insert or update on public.character_members
  for each row execute function public.validate_character_member();

create function public.guard_character_kind_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.kind is distinct from old.kind and exists (
    select 1 from public.character_members m where m.couple_id = old.id or m.member_id = old.id
  ) then
    raise exception 'characters: não é possível mudar o tipo de uma personagem que tem vínculos de casal' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger characters_guard_kind before update of kind on public.characters
  for each row execute function public.guard_character_kind_change();

create table public.story_characters (
  story_id uuid not null references public.stories (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  role text not null default 'protagonist' check (role in ('protagonist', 'supporting')),
  primary key (story_id, character_id)
);

create index story_characters_character_id_idx on public.story_characters (character_id);

-- Seguir personagem não ocupa vaga grátis: é só um aviso de novidades.
create table public.character_follows (
  user_id uuid not null references public.profiles (id) on delete cascade,
  character_id uuid not null references public.characters (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, character_id)
);

create index character_follows_character_id_idx on public.character_follows (character_id);

-------------------------------------------------------------------------------
-- Catálogo de personagens (contagens calculadas)
--   published_stories: novelinhas publicadas ligadas à personagem + as dos casais de que ela faz parte
--   origins: a própria origem, ou a união das origens dos membros (casal)
-------------------------------------------------------------------------------
create view public.character_catalog
with (security_invoker = on) as
select
  c.*,
  (
    select count(distinct s.id)::int
    from public.stories s
    where s.status = 'published'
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
    select max(s.premiere_at)
    from public.stories s
    where s.status = 'published'
      and s.id in (
        select sc.story_id from public.story_characters sc where sc.character_id = c.id
        union
        select sc.story_id
        from public.story_characters sc
        join public.character_members m on m.couple_id = sc.character_id
        where m.member_id = c.id
      )
  ) as latest_premiere_at
from public.characters c;

-------------------------------------------------------------------------------
-- RLS
-------------------------------------------------------------------------------
alter table public.characters enable row level security;
alter table public.character_members enable row level security;
alter table public.story_characters enable row level security;
alter table public.character_follows enable row level security;

-- Rascunho só o admin vê. A regra "tem ao menos uma novelinha publicada" fica na view/consultas.
create policy "characters: read published" on public.characters
  for select to authenticated
  using ((status = 'published' and (select public.is_adult())) or (select public.is_admin()));
create policy "characters: admin write" on public.characters
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Vínculos só aparecem quando as duas pontas são visíveis (o RLS das tabelas referenciadas vale dentro do exists).
create policy "character_members: read visible" on public.character_members
  for select to authenticated
  using (
    exists (select 1 from public.characters c where c.id = couple_id)
    and exists (select 1 from public.characters c where c.id = member_id)
  );
create policy "character_members: admin write" on public.character_members
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "story_characters: read visible" on public.story_characters
  for select to authenticated
  using (
    exists (select 1 from public.stories s where s.id = story_id)
    and exists (select 1 from public.characters c where c.id = character_id)
  );
create policy "story_characters: admin write" on public.story_characters
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "character_follows: read own" on public.character_follows
  for select to authenticated
  using (user_id = (select auth.uid()) and (select public.is_adult()));
create policy "character_follows: insert own" on public.character_follows
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (select public.is_adult())
    and exists (select 1 from public.characters c where c.id = character_id)
  );
create policy "character_follows: delete own" on public.character_follows
  for delete to authenticated
  using (user_id = (select auth.uid()) and (select public.is_adult()));

-- Visitantes sem login não enxergam nada de personagens.
revoke all on public.characters, public.character_members, public.story_characters, public.character_follows, public.character_catalog from anon;

-------------------------------------------------------------------------------
-- Storage: fotos de perfil (bucket público; escrita só admin, como as capas)
-------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('character-avatars', 'character-avatars', true, 10485760, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;

create policy "character-avatars: admin write" on storage.objects
  for all to authenticated
  using (bucket_id = 'character-avatars' and (select public.is_admin()))
  with check (bucket_id = 'character-avatars' and (select public.is_admin()));

-- O elenco escolhido para uma geração fica em generation_jobs.settings (jsonb) como "castIds": uuid[].
comment on column public.generation_jobs.settings is
  '{ chapters, tier, intensity, wordsPerChapter, images, narration, ambient, textModel, castIds: uuid[], models: {...} }';
