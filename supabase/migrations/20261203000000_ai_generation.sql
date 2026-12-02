-- Geração de novelinhas com IA (admin): tema + contexto → bíblia, capa, capítulos,
-- imagens, narração e som ambiente. Tudo nasce como rascunho para revisão humana.

-- Som ambiente: toca em loop durante a leitura (não aparece no meio do texto).
alter type public.asset_kind add value if not exists 'ambient';

create type public.generation_status as enum ('running', 'paused', 'done', 'failed', 'canceled');
create type public.generation_step_kind as enum ('bible', 'cover', 'chapter_text', 'chapter_image', 'narration', 'ambient');
create type public.generation_step_status as enum ('pending', 'running', 'waiting', 'done', 'failed', 'skipped');

create table public.generation_jobs (
  id uuid primary key default gen_random_uuid(),
  story_id uuid references public.stories (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  theme text not null,
  context_prompt text not null default '',
  -- { chapters, tier, intensity, images, narration, ambient, models: {...} }
  settings jsonb not null default '{}',
  -- Bíblia da história gerada no primeiro passo (personagens, arco, roteiro por capítulo).
  bible jsonb,
  status public.generation_status not null default 'running',
  error text,
  cost_usd numeric(10, 4) not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index generation_jobs_story_id_idx on public.generation_jobs (story_id);
create index generation_jobs_created_by_idx on public.generation_jobs (created_by);

create trigger generation_jobs_updated_at before update on public.generation_jobs
  for each row execute function public.set_updated_at();

create table public.generation_steps (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.generation_jobs (id) on delete cascade,
  position int not null,
  kind public.generation_step_kind not null,
  chapter_number int,
  status public.generation_step_status not null default 'pending',
  attempts int not null default 0,
  -- Id de fila em provedores assíncronos (ex.: áudio da Venice).
  external_id text,
  result jsonb,
  error text,
  started_at timestamptz,
  finished_at timestamptz,
  unique (job_id, position)
);

create index generation_steps_job_status_idx on public.generation_steps (job_id, status, position);

alter table public.generation_jobs enable row level security;
alter table public.generation_steps enable row level security;

create policy "generation_jobs: admin" on public.generation_jobs
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "generation_steps: admin" on public.generation_steps
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
