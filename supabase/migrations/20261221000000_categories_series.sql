-- Categorias (temas) e séries (dez/2026).
--
-- 1) CATEGORIAS: agrupam histórias por tema (uma história pode ter várias). Cada categoria tem página própria
--    (nome, descrição, capa) e um briefing base (brief_theme, brief_context) que o admin usa para preencher o
--    "Gerar com IA". Não mudam nenhuma regra de acesso: o acesso continua POR HISTÓRIA (story_access).
--    A intensidade continua só nas tags (tag_kind = 'intensity'); categoria não a duplica.
-- 2) SÉRIES: entidade própria (título, sinopse, capa) com uma personagem ou um casal dono (opcional) que agrupa
--    algumas histórias em ordem. Cada história é completa por si; a série só as liga. Montada à mão pelo admin.
--    Uma história pertence a NO MÁXIMO UMA série (series_stories.story_id é a chave primária).
--
-- Visibilidade (nunca vaza rascunho nem agendada):
--   * categories/series: leitora só vê as publicadas (published); admin vê tudo.
--   * story_categories/series_stories: leitora só vê o vínculo quando a categoria/série está publicada E a história
--     está liberada (story_is_released: publicada e publish_at <= now()); admin vê tudo.
--   * Escrita só admin. Excluir história remove os vínculos; excluir categoria/série remove os vínculos sem apagar
--     histórias; excluir a personagem dona deixa a série sem dono (on delete set null).
-- Capas: arquivos no prefixo `covers/` do bucket (lib/storage.ts) e saem pela rota pública /media, como as das histórias.

-------------------------------------------------------------------------------
-- Tabelas
-------------------------------------------------------------------------------
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  name text not null check (length(btrim(name)) > 0),
  -- Texto para leitoras (pt-BR), na página da categoria.
  description text not null default '',
  cover_path text,
  cover_alt text,
  -- Briefing base para o "Gerar com IA" (Tema e Contexto do formulário); o admin pode editar antes de gerar.
  brief_theme text not null default '',
  brief_context text not null default '',
  published boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index categories_published_sort_idx on public.categories (published, sort_order);

create trigger categories_updated_at before update on public.categories
  for each row execute function public.set_updated_at();

create table public.story_categories (
  story_id uuid not null references public.stories (id) on delete cascade,
  category_id uuid not null references public.categories (id) on delete cascade,
  primary key (story_id, category_id)
);

create index story_categories_category_id_idx on public.story_categories (category_id);

create table public.series (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  title text not null check (length(btrim(title)) > 0),
  synopsis text not null default '',
  cover_path text,
  cover_alt text,
  -- Personagem ou casal dono da série (opcional). Excluir a personagem não apaga a série.
  character_id uuid references public.characters (id) on delete set null,
  published boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index series_character_id_idx on public.series (character_id);
create index series_published_sort_idx on public.series (published, sort_order);

create trigger series_updated_at before update on public.series
  for each row execute function public.set_updated_at();

-- Uma história em no máximo uma série (PK em story_id). `position` (1, 2, 3...) é a ordem de leitura. A unicidade
-- (series_id, position) é DEFERÍVEL: dentro de um único comando (ex.: update ... set position = position + 1) ela só é
-- conferida no fim do comando, então reordenar não esbarra em duplicatas passageiras. Pode haver lacunas (ao excluir
-- uma história do meio); "Parte X de N" é calculada só entre as histórias liberadas (lib/data.ts).
create table public.series_stories (
  story_id uuid primary key references public.stories (id) on delete cascade,
  series_id uuid not null references public.series (id) on delete cascade,
  position int not null check (position >= 1),
  constraint series_stories_series_position_key unique (series_id, position) deferrable initially immediate
);

-- A unique (series_id, position) também serve de índice para a FK series_id e para ordenar a série por posição.
comment on constraint series_stories_series_position_key on public.series_stories is
  'Posição única por série; deferível (initially immediate) para permitir reordenar.';

-------------------------------------------------------------------------------
-- Catálogos (contagens calculadas, no molde de character_catalog)
--   published_stories: histórias LIBERADAS (published e publish_at <= now()) ligadas à categoria/série. O filtro é
--   explícito: admin (que pela RLS vê rascunhos) recebe o mesmo número que a leitora.
-------------------------------------------------------------------------------
create view public.category_catalog
with (security_invoker = on) as
select
  c.*,
  (
    select count(distinct s.id)::int
    from public.story_categories sc
    join public.stories s on s.id = sc.story_id
    where sc.category_id = c.id
      and s.status = 'published' and s.publish_at is not null and s.publish_at <= now()
  ) as published_stories
from public.categories c;

create view public.series_catalog
with (security_invoker = on) as
select
  s.*,
  (
    select count(distinct st.id)::int
    from public.series_stories ss
    join public.stories st on st.id = ss.story_id
    where ss.series_id = s.id
      and st.status = 'published' and st.publish_at is not null and st.publish_at <= now()
  ) as published_stories,
  -- Dono: a leitora só enxerga a personagem publicada (RLS de characters); rascunho vem como null.
  ch.name as owner_name,
  ch.slug as owner_slug,
  ch.kind as owner_kind
from public.series s
left join public.characters ch on ch.id = s.character_id;

-------------------------------------------------------------------------------
-- RLS
-------------------------------------------------------------------------------
alter table public.categories enable row level security;
alter table public.story_categories enable row level security;
alter table public.series enable row level security;
alter table public.series_stories enable row level security;

create policy "categories: read published" on public.categories
  for select to authenticated
  using ((published and (select public.is_adult())) or (select public.is_admin()));
create policy "categories: admin write" on public.categories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "story_categories: read visible" on public.story_categories
  for select to authenticated
  using (
    (select public.is_admin())
    or (
      (select public.is_adult())
      and public.story_is_released(story_id)
      and exists (select 1 from public.categories c where c.id = category_id and c.published)
    )
  );
create policy "story_categories: admin write" on public.story_categories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "series: read published" on public.series
  for select to authenticated
  using ((published and (select public.is_adult())) or (select public.is_admin()));
create policy "series: admin write" on public.series
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "series_stories: read visible" on public.series_stories
  for select to authenticated
  using (
    (select public.is_admin())
    or (
      (select public.is_adult())
      and public.story_is_released(story_id)
      and exists (select 1 from public.series s where s.id = series_id and s.published)
    )
  );
create policy "series_stories: admin write" on public.series_stories
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- Visitantes sem login não enxergam nada de categorias nem de séries.
revoke all on public.categories, public.story_categories, public.series, public.series_stories,
  public.category_catalog, public.series_catalog from anon;
