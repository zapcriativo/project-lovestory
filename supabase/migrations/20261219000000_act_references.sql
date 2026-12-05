-- Imagens de referência de pose por ato da cena íntima (admin sobe desenhos/manequins; a geração e a edição de imagem
-- íntima usam UMA delas, sorteada, só para copiar a posição dos corpos). `act_id` é um id de lib/ai/acts.ts (validado
-- no app, que é a fonte do catálogo). Até 5 por ato (trigger com lock). Arquivos no bucket lógico `act-references`
-- (privado, nunca público). Só admin lê e escreve; ninguém mais enxerga a tabela.

create table public.act_references (
  id uuid primary key default gen_random_uuid(),
  act_id text not null check (char_length(act_id) between 1 and 60),
  path text not null unique check (char_length(path) between 1 and 512),
  position integer not null default 0,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index act_references_act_id_idx on public.act_references (act_id, position);
create index act_references_created_by_idx on public.act_references (created_by);

alter table public.act_references enable row level security;
revoke all on public.act_references from public, anon, authenticated;
grant select, insert, delete on public.act_references to authenticated;
grant all on public.act_references to service_role;

create policy "act_references: admin read" on public.act_references
  for select to authenticated using ((select public.is_admin()));
create policy "act_references: admin insert" on public.act_references
  for insert to authenticated with check ((select public.is_admin()));
create policy "act_references: admin delete" on public.act_references
  for delete to authenticated using ((select public.is_admin()));

-- Limite de 5 por ato, à prova de corrida: o lock por ato serializa os inserts concorrentes do mesmo ato.
-- Também numera `position` (próxima da fila).
create function public.act_references_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
  v_next integer;
begin
  -- O trigger roda antes do RLS: quem não é admin leva o erro de permissão, nunca o do limite.
  if not (select public.is_admin()) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('act_references:' || new.act_id));
  select count(*), coalesce(max(position) + 1, 0) into v_count, v_next
    from public.act_references where act_id = new.act_id;
  if v_count >= 5 then
    raise exception 'act_references_limit' using errcode = '23514', detail = 'Cada ato aceita até 5 imagens de referência.';
  end if;
  new.position := v_next;
  return new;
end;
$$;
revoke all on function public.act_references_before_insert() from public, anon, authenticated;

create trigger act_references_limit
  before insert on public.act_references
  for each row execute function public.act_references_before_insert();
