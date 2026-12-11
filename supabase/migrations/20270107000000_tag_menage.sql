-- Novo estilo "Ménage" (ménage à trois: três adultos numa mesma cena). Tag de estilo como casal, voyeur, poliamor...
-- Aparece no grupo "Estilo" do "Gerar com IA" e no filtro de tags da busca. A geração com IA trata a tag
-- (lib/ai/menage.ts): elenco de 3 adultos, consentimento de todos, atos e imagens a três.
-- Idempotente: se a tag já existir (criada à mão pelo admin), nada muda.

insert into public.tags (slug, name, kind, sort_order)
values ('menage', 'Ménage', 'style', 25)
on conflict (slug) do nothing;

-- Rótulos nos idiomas extras do site (pt-BR é o nome da própria tag; só entram idiomas que existirem em public.languages).
insert into public.tag_translations (tag_id, language, name)
select t.id, v.language, v.name
from public.tags t
cross join (values
  ('en', 'Threesome'),
  ('es', 'Trío'),
  ('fr', 'Ménage à trois')
) as v (language, name)
where t.slug = 'menage'
  and exists (select 1 from public.languages l where l.code = v.language)
on conflict (tag_id, language) do nothing;
