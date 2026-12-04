-- Camada de compatibilidade Supabase -> Postgres puro. Aplicar ANTES de supabase/migrations/.
-- Roda como app_owner (dono do banco; não superusuário). Roles ficam em db/roles.sql.
-- Objetivo: as migrations e os testes pgTAP existentes rodam sem edição.

-- Schemas ---------------------------------------------------------------------
create schema if not exists extensions;   -- pgTAP: `create extension pgtap with schema extensions`
create schema if not exists auth;
create schema if not exists storage;

grant usage on schema public, extensions, auth, storage to anon, authenticated, service_role;

-- Default privileges iguais ao Supabase: objetos criados por app_owner em public/storage ficam
-- acessíveis a anon/authenticated/service_role (RLS e revokes das migrations restringem depois).
alter default privileges for role app_owner in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role app_owner in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role app_owner in schema public grant all on functions to anon, authenticated, service_role;
alter default privileges for role app_owner in schema storage grant all on tables to anon, authenticated, service_role;
alter default privileges for role app_owner in schema storage grant all on sequences to anon, authenticated, service_role;
alter default privileges for role app_owner in schema storage grant all on functions to anon, authenticated, service_role;

-- auth: identidade da pessoa logada -------------------------------------------------
-- O servidor injeta as claims por transação (set_config(..., true)); aqui só lemos.
-- Ordem: JWT completo -> claim isolada (formato antigo) -> app.user_id. Vazio/inválido = null.
create or replace function auth.uid()
returns uuid
language sql
stable
set search_path = ''
as $$
  select case
    when v ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then v::uuid
    else null
  end
  from (
    select coalesce(
      nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', ''),
      nullif(current_setting('request.jwt.claim.sub', true), ''),
      nullif(current_setting('app.user_id', true), '')
    ) as v
  ) c
$$;

create or replace function auth.jwt()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

create or replace function auth.role()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(auth.jwt() ->> 'role', '')
$$;

revoke all on function auth.uid(), auth.jwt(), auth.role() from public;
grant execute on function auth.uid(), auth.jwt(), auth.role() to anon, authenticated, service_role;

-- auth.users: no destino será a tabela de usuárias do login próprio (Better Auth).
create table if not exists auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  email_verified boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- Sem grants para anon/authenticated/service_role: ninguém lê usuárias pela API de dados.
revoke all on auth.users from public;

-- storage: stubs para as instruções de storage das migrations --------------------------
-- No destino os arquivos ficam em bucket S3; estas tabelas só mantêm as migrations idempotentes.
create table if not exists storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table storage.buckets enable row level security;

create table if not exists storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text,
  owner uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  metadata jsonb
);
alter table storage.objects enable row level security;
grant all on storage.buckets, storage.objects to anon, authenticated, service_role;
