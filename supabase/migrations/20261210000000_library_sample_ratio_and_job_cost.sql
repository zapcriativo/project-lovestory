-- 1) Biblioteca: fração da amostra de várias histórias numa consulta só (evita um story_sample por item).
--    Mesma conta e mesma regra de acesso de story_sample(): história sem acesso não aparece.
create function public.story_sample_ratios(p_stories uuid[])
returns table (story_id uuid, sample_ratio real)
language sql
stable
security definer
set search_path = ''
as $$
  select c.story_id,
    (case when public.story_text_weight(c.body) = 0 then 0
      else least(1.0, public.story_text_weight(c.sample)::numeric / public.story_text_weight(c.body)) end)::real
  from public.story_contents c
  where c.story_id = any (p_stories)
    and cardinality(p_stories) <= 500
    and public.story_access(c.story_id) <> 'none';
$$;

comment on function public.story_sample_ratios(uuid[]) is
  'Fração (0–1) do texto completo coberta pela amostra, para várias histórias (espelho de story_sample().sample_ratio).';

revoke execute on function public.story_sample_ratios(uuid[]) from anon, public;
grant execute on function public.story_sample_ratios(uuid[]) to authenticated;

-- 2) Custo das gerações: soma atômica (sem ler-e-regravar, que perde parcelas quando dois passos terminam juntos).
--    security invoker: vale o RLS de generation_jobs (só admin).
create function public.add_generation_cost(p_job uuid, p_usd numeric)
returns void
language sql
security invoker
set search_path = ''
as $$
  update public.generation_jobs
  set cost_usd = cost_usd + greatest(coalesce(p_usd, 0), 0)
  where id = p_job;
$$;

revoke execute on function public.add_generation_cost(uuid, numeric) from anon, public;
grant execute on function public.add_generation_cost(uuid, numeric) to authenticated;
