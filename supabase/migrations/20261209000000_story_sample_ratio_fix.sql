-- Correção: story_sample() declarava `sample_ratio real`, mas real / int vira double precision e a
-- função falhava ("structure of query does not match function result type"). Mesmo contrato.
create or replace function public.story_sample(p_story uuid)
returns table (sample text, sample_ratio real)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if public.story_access(p_story) = 'none' then
    return;
  end if;
  return query
    select c.sample,
      (case when public.story_text_weight(c.body) = 0 then 0
        else least(1.0, public.story_text_weight(c.sample)::numeric / public.story_text_weight(c.body)) end)::real
    from public.story_contents c
    where c.story_id = p_story;
end;
$$;

revoke execute on function public.story_sample(uuid) from anon, public;
grant execute on function public.story_sample(uuid) to authenticated;
