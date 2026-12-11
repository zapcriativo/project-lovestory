-- Prazer Guiado: login obrigatório; conta grátis faz UMA sessão completa, uma única vez (vitalícia); Premium e admin sem limite.
--
-- Regras (decisão do produto, jan/2027):
--   * Visitante (anon) nunca tem acesso: nada muda nas políticas (REVOKE de anon segue valendo).
--   * Conta grátis adulta: 'free_available' até INICIAR uma sessão; ao iniciar, a linha em guided_sessions nasce com
--     free_trial = true e a conta passa a 'free_used' para sempre (não renova por mês; virar Premium e expirar não devolve).
--   * A cota é uma linha: índice único parcial (user_id) where free_trial. Duas abas iniciando juntas: a segunda inserção
--     espera a primeira e falha com 23505 (ou, se a primeira já commitou, a política de INSERT recusa com 42501).
--     O app inicia dentro de UMA transação (insere, assina os arquivos e devolve): se algo falhar antes de entregar o roteiro,
--     tudo volta atrás e a cota NÃO é gasta.
--   * NÃO há retomada: iniciou, a cota está gasta; sair ou recarregar perde a sessão. Depois disso a conta grátis volta a
--     ouvir só a introdução e vê o convite para /assinatura.
--
-- Estados de guided_access(): 'none' (sem login, sem idade confirmada), 'premium' (assinatura, concessão ou admin),
-- 'free_available', 'free_used'.
--
-- Quem lê o quê:
--   * can_use_guided() (catálogo completo: falas, atos): premium e free_available (precisa do catálogo para montar a sessão).
--   * readable_guided_media (arquivos assinados): premium e admin como antes; conta grátis só durante a ENTREGA da sessão que
--     ela acabou de registrar: guided_free_delivering() é verdadeira só na MESMA transação que inseriu a linha free_trial
--     (created_at = now(), que é o início da transação). Em qualquer outra transação, só o áudio das introduções (convite).

alter table public.guided_sessions
  add column free_trial boolean not null default false;

comment on column public.guided_sessions.free_trial is
  'true = a sessão grátis da conta (no máximo uma por conta, para sempre; índice único parcial).';
comment on column public.guided_sessions.locked is
  'Obsoleto: antes marcava a sessão só com a introdução (conta grátis). Sessões novas sempre false.';

create unique index guided_sessions_one_free_trial_idx on public.guided_sessions (user_id) where free_trial;

-- Verdadeira só na transação que acabou de registrar a sessão grátis da pessoa (created_at = now() = início da transação).
-- É a entrega da sessão: nenhuma outra transação, mesmo da mesma conta, enxerga isso depois.
create function public.guided_free_delivering()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.guided_sessions s
    where s.user_id = (select auth.uid())
      and s.free_trial
      and s.created_at = now()
      and public.is_adult()
  );
$$;

comment on function public.guided_free_delivering() is
  'true só na mesma transação que registrou a sessão grátis da pessoa logada (entrega do roteiro); sem retomada depois.';

revoke execute on function public.guided_free_delivering() from public, anon;
grant execute on function public.guided_free_delivering() to authenticated, service_role;

create function public.guided_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select auth.uid()) is null or not public.is_adult() then 'none'
    when public.has_premium() or public.is_admin() then 'premium'
    when exists (
      select 1 from public.guided_sessions s where s.user_id = (select auth.uid()) and s.free_trial
    ) then 'free_used'
    else 'free_available'
  end;
$$;

comment on function public.guided_access() is
  'Acesso ao Prazer Guiado da pessoa logada: none | premium (assinatura, concessão ou admin) | free_available (a sessão grátis ainda não foi iniciada) | free_used.';

revoke execute on function public.guided_access() from public, anon;
grant execute on function public.guided_access() to authenticated, service_role;

-- Catálogo completo (falas, atos): premium e conta grátis com a sessão por iniciar (precisa do catálogo para montá-la).
-- Antes: só Premium/admin.
create or replace function public.can_use_guided()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.guided_access() in ('premium', 'free_available');
$$;

comment on function public.can_use_guided() is
  'Catálogo completo do Prazer Guiado legível: Premium/admin e conta grátis com a sessão grátis ainda disponível (sem retomada).';

-- Arquivos: Premium/admin como antes; conta grátis só na entrega da sessão que acabou de iniciar; senão, só as introduções
-- publicadas.
create or replace function public.readable_guided_media(p_paths text[])
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_admin boolean := public.is_admin();
  v_full boolean := public.guided_access() = 'premium' or public.guided_free_delivering();
begin
  if not v_admin and not public.is_adult() then
    return;
  end if;
  return query
    select distinct p
    from unnest(p_paths) p
    where p is not null
      and (
        exists (
          select 1 from public.guided_lines l
          where (
              l.audio_path = p
              or (l.audio_parts is not null and l.audio_parts @> jsonb_build_array(jsonb_build_object('path', p)))
            )
            and (v_admin or (l.published and (l.kind = 'intro' or v_full)))
        )
        or ((v_admin or v_full) and exists (
          select 1 from public.guided_acts a where a.image_path = p and (v_admin or a.published)
        ))
        or ((v_admin or v_full) and exists (
          select 1 from public.guided_music m where m.audio_path = p and (v_admin or m.published)
        ))
      );
end;
$$;

comment on function public.readable_guided_media(text[]) is
  'Arquivos de guided-media/ que a pessoa logada pode ler: admin tudo que é referenciado; Premium e conta grátis só na transação que iniciou a sua sessão grátis o publicado; senão só o áudio das introduções publicadas.';

revoke execute on function public.readable_guided_media(text[]) from public, anon;
grant execute on function public.readable_guided_media(text[]) to authenticated;

-- Registro de sessão: Premium/admin (não grátis) ou conta grátis com a sessão grátis ainda disponível (free_trial = true).
drop policy "guided_sessions: insert own" on public.guided_sessions;
create policy "guided_sessions: insert own" on public.guided_sessions
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and (
      (not free_trial and (select public.guided_access()) = 'premium')
      or (free_trial and (select public.guided_access()) = 'free_available')
    )
  );

-- Ninguém além do banco mexe no que já foi registrado (a cota não pode ser apagada/alterada pela conta).
revoke update, delete on public.guided_sessions from authenticated;
