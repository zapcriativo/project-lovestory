-- Tabelas do Better Auth no schema `auth` (login próprio). Aplicar DEPOIS de db/compat.sql e ANTES das migrations
-- (o gatilho on_auth_user_created, criado numa migration, depende de auth.users). Roda como app_owner. Idempotente.
-- Em produção (Railway) rodar este arquivo uma vez, logo depois do compat.sql.
--
-- auth.users já existe no compat.sql (id uuid, email, raw_user_meta_data jsonb, email_verified, created_at, updated_at);
-- aqui acrescentamos o que o Better Auth exige (name, image). Os nomes das colunas são mapeados em lib/auth.ts.

alter table auth.users add column if not exists name text not null default '';
alter table auth.users add column if not exists image text;

create table if not exists auth.session (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null unique,
  expires_at timestamptz not null,
  ip_address text,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists session_user_id_idx on auth.session (user_id);

create table if not exists auth.account (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  account_id text not null,
  provider_id text not null,
  access_token text,
  refresh_token text,
  id_token text,
  access_token_expires_at timestamptz,
  refresh_token_expires_at timestamptz,
  scope text,
  password text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists account_user_id_idx on auth.account (user_id);

create table if not exists auth.verification (
  id uuid primary key default gen_random_uuid(),
  identifier text not null,
  value text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists verification_identifier_idx on auth.verification (identifier);

-- Limite de tentativas do Better Auth guardado no banco (a memória não serve em serverless).
create table if not exists auth.rate_limit (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  count integer not null,
  last_request bigint not null
);

-- Tudo isso é invisível para a API de dados (anon/authenticated/service_role): só o login do Better Auth escreve.
revoke all on auth.session, auth.account, auth.verification, auth.rate_limit from public;
grant select, insert, update, delete on auth.users, auth.session, auth.account, auth.verification, auth.rate_limit to app_auth;
grant usage on schema auth to app_auth;

-- O perfil existe? (sessão órfã). Security definer: o login do Better Auth não lê public.profiles.
-- plpgsql de propósito: a tabela só existe depois das migrations.
create or replace function auth.profile_exists(p_user_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  return exists (select 1 from public.profiles where id = p_user_id);
end;
$$;
revoke all on function auth.profile_exists(uuid) from public;
revoke all on function auth.profile_exists(uuid) from anon, authenticated, service_role;
grant execute on function auth.profile_exists(uuid) to app_auth;
