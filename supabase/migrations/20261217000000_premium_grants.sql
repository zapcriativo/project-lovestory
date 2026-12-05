-- Premium concedido pelo admin ("Tornar Premium"), sem assinatura e sem data de fim: vale até o admin retirar.
-- Para a leitora é Premium normal (has_premium() verdadeira): texto, áudio e imagens íntimas, pelas mesmas funções
-- de acesso (story_access, can_read_story_media...), que já dependem de has_premium().
-- Independente de `subscriptions`: o billing (applyBillingEvent) só escreve em `subscriptions` e nunca toca aqui;
-- retirar a concessão não mexe na assinatura e expirar/cancelar a assinatura não tira a concessão.
-- Escrita SÓ por public.set_premium_grant() (security definer, checa admin). Nenhum papel escreve direto na tabela.

-------------------------------------------------------------------------------
-- Tabelas
-------------------------------------------------------------------------------
create table public.premium_grants (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  granted_by uuid references public.profiles (id) on delete set null,
  granted_at timestamptz not null default now()
);
create index premium_grants_granted_by_idx on public.premium_grants (granted_by);

-- Histórico (auditoria): cada concessão/retirada, quem fez e quando. Só leitura para admin.
create table public.premium_grant_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  granted boolean not null,
  changed_by uuid references public.profiles (id) on delete set null,
  changed_at timestamptz not null default now()
);
create index premium_grant_log_user_id_idx on public.premium_grant_log (user_id, changed_at desc);
create index premium_grant_log_changed_by_idx on public.premium_grant_log (changed_by);

alter table public.premium_grants enable row level security;
alter table public.premium_grant_log enable row level security;

-- Só admin lê (a leitora não precisa: has_premium()/premium_source() são security definer). Visitante, nada.
revoke all on public.premium_grants, public.premium_grant_log from public, anon, authenticated;
grant select on public.premium_grants, public.premium_grant_log to authenticated;
grant all on public.premium_grants, public.premium_grant_log to service_role;

create policy "premium_grants: admin read" on public.premium_grants
  for select to authenticated using ((select public.is_admin()));
create policy "premium_grant_log: admin read" on public.premium_grant_log
  for select to authenticated using ((select public.is_admin()));

-------------------------------------------------------------------------------
-- Funções de acesso
-------------------------------------------------------------------------------
-- Assinatura paga valendo agora (cancelada continua valendo até o fim do período pago).
create function public.has_paid_subscription()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.subscriptions s
    where s.user_id = (select auth.uid())
      and s.status in ('active', 'canceled', 'past_due')
      and s.current_period_end > now()
  );
$$;

create function public.has_premium_grant()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.premium_grants g where g.user_id = (select auth.uid()));
$$;

-- Mesma assinatura de antes: story_access/can_read_full/can_read_story_media passam a valer com a concessão.
create or replace function public.has_premium()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.has_paid_subscription() or public.has_premium_grant();
$$;

-- De onde vem o Premium (para a tela de conta/assinatura): 'subscription' tem prioridade (a pessoa paga e
-- precisa poder gerenciar a cobrança); 'grant' = concedido pelo admin; null = sem Premium.
create function public.premium_source()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when public.has_paid_subscription() then 'subscription'
    when public.has_premium_grant() then 'grant'
  end;
$$;

revoke all on function public.has_paid_subscription(), public.has_premium_grant(), public.premium_source() from public;
grant execute on function public.has_paid_subscription(), public.has_premium_grant(), public.premium_source()
  to anon, authenticated, service_role;

-------------------------------------------------------------------------------
-- Admin: conceder/retirar e listar usuárias
-------------------------------------------------------------------------------
create function public.set_premium_grant(p_user uuid, p_granted boolean)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_changed int;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_user is null or p_granted is null then
    raise exception 'invalid_input' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles where id = p_user) then
    raise exception 'user_not_found' using errcode = 'P0002';
  end if;

  if p_granted then
    insert into public.premium_grants (user_id, granted_by) values (p_user, (select auth.uid()))
    on conflict (user_id) do nothing;
  else
    delete from public.premium_grants where user_id = p_user;
  end if;
  get diagnostics v_changed = row_count;

  -- Só registra mudança de verdade (marcar o que já está marcado não polui o histórico).
  if v_changed > 0 then
    insert into public.premium_grant_log (user_id, granted, changed_by) values (p_user, p_granted, (select auth.uid()));
  end if;
end;
$$;

-- Lista para o admin, com e-mail (auth.users, invisível para os papéis da API). Busca por nome ou e-mail
-- (sem diferenciar maiúsculas; % e _ da busca são literais). total = total de linhas da busca (paginação).
create function public.admin_list_users(p_q text default null, p_limit int default 20, p_offset int default 0)
returns table (
  id uuid,
  email text,
  display_name text,
  created_at timestamptz,
  role public.user_role,
  premium_granted boolean,
  has_subscription boolean,
  subscription_status public.subscription_status,
  total bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pattern text;
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_pattern := nullif(btrim(coalesce(p_q, '')), '');
  if v_pattern is not null then
    v_pattern := '%' || replace(replace(replace(v_pattern, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;

  return query
  select
    p.id,
    u.email::text,
    p.display_name,
    p.created_at,
    p.role,
    (g.user_id is not null),
    coalesce(s.status in ('active', 'canceled', 'past_due') and s.current_period_end > now(), false),
    s.status,
    count(*) over ()
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.premium_grants g on g.user_id = p.id
  left join public.subscriptions s on s.user_id = p.id
  where v_pattern is null or u.email ilike v_pattern or p.display_name ilike v_pattern
  order by p.created_at desc, p.id
  limit least(greatest(coalesce(p_limit, 20), 1), 100)
  offset greatest(coalesce(p_offset, 0), 0);
end;
$$;

revoke all on function public.set_premium_grant(uuid, boolean), public.admin_list_users(text, int, int) from public, anon;
grant execute on function public.set_premium_grant(uuid, boolean), public.admin_list_users(text, int, int) to authenticated;
