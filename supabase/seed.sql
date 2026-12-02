-- Seed de desenvolvimento: tags + 5 novelinhas (3 grátis, 2 Premium) com 6 capítulos cada.
-- Os textos são de exemplo; os definitivos entram pelo admin.
-- As datas são relativas a "agora": capítulos saem às segundas, 19h de Brasília.

insert into public.tags (slug, name, kind, sort_order) values
  ('safico', 'Sáfico', 'representation', 10),
  ('lesbico', 'Lésbico', 'representation', 11),
  ('gay', 'Gay', 'representation', 12),
  ('hetero', 'Hétero', 'representation', 13),
  ('bi', 'Bi', 'representation', 14),
  ('trans', 'Trans', 'representation', 15),
  ('casal', 'Casal', 'style', 20),
  ('voyeur', 'Voyeur', 'style', 21),
  ('reencontro', 'Reencontro', 'style', 22),
  ('desconhecidos', 'Desconhecidos', 'style', 23),
  ('poliamor', 'Poliamor', 'style', 24),
  ('leve', 'Leve', 'intensity', 30),
  ('media', 'Média', 'intensity', 31),
  ('intensa', 'Intensa', 'intensity', 32);

-- Segunda-feira 19h (Brasília) mais recente que já passou.
create temporary table seed_clock as
select case
  when monday_19 <= now() then monday_19
  else monday_19 - interval '7 days'
end as last_release
from (
  select (date_trunc('week', now() at time zone 'America/Sao_Paulo') + interval '19 hours')
    at time zone 'America/Sao_Paulo' as monday_19
) t;

-- published = quantos capítulos já saíram.
create temporary table seed_stories (
  slug text, title text, tagline text, synopsis text, tier public.story_tier,
  featured boolean, published int, tags text[], chapter_titles text[], cover_brief text
);

insert into seed_stories values
(
  'depois-da-meia-noite', 'Depois da meia-noite',
  'Um encontro improvável em um bar de São Paulo e tudo o que vem depois.',
  'Um encontro improvável em um bar de São Paulo aproxima duas mulheres de mundos diferentes. Entre conversas madrugada adentro, o que era só uma noite ganha contornos de algo muito maior.',
  'free', true, 3, array['safico', 'desconhecidos', 'media'],
  array['A última mesa', 'Sem planos', 'O dia seguinte', 'Entre mensagens', 'Um convite', 'Amanhecer'],
  'Duas mulheres no balcão de um bar à meia-noite, janela com luzes de São Paulo; uma de cabelos cacheados escuros e tatuagem floral no ombro, outra loira de cabelo preso e camisa clara; quase se beijam.'
),
(
  'verao-em-ubatuba', 'Verão em Ubatuba',
  'Uma casa de praia emprestada, um vizinho que toca violão e um verão que não devia acabar.',
  'Lia foi para Ubatuba para terminar a tese e esquecer um noivado desfeito. Não contava com Caio, o vizinho que conserta pranchas de dia e toca violão no deck à noite.',
  'free', false, 5, array['hetero', 'casal', 'leve'],
  array['Chave debaixo do vaso', 'O vizinho do deck', 'Maré baixa', 'Chuva de verão', 'Fogueira', 'Última noite'],
  'Casal no deck de uma casa de praia ao pôr do sol; mulher negra de cabelos crespos e vestido leve, homem de pele morena abraçando-a por trás; céu rosado e âmbar.'
),
(
  'entre-cidades', 'Entre cidades',
  'Rio e Lisboa, dois fusos e uma vontade que não cabe na tela do celular.',
  'Rafael e Tomás se conheceram em um congresso no Rio e passaram três dias inseparáveis. Agora um oceano os separa — e cada chamada de vídeo deixa a distância mais difícil de suportar.',
  'free', false, 2, array['gay', 'reencontro', 'media'],
  array['Três dias no Rio', 'Fuso horário', 'Tela dividida', 'Passagem só de ida', 'Lisboa às seis', 'Ficar'],
  'Dois homens numa rua de prédios antigos ao entardecer, um de cabelo escuro cacheado e jaqueta, outro loiro platinado de camisa preta, rostos muito próximos.'
),
(
  'a-mesma-chuva', 'A mesma chuva',
  'Dez anos depois, duas ex-namoradas dividem um abrigo durante o temporal.',
  'Helena e Marina não se falam há dez anos. Um temporal em Curitiba as obriga a dividir um abrigo de ônibus — e depois, um apartamento sem luz cheio de lembranças.',
  'premium', false, 6, array['lesbico', 'reencontro', 'intensa'],
  array['Abrigo', 'Sem luz', 'O que ficou', 'Café frio', 'Janela embaçada', 'A mesma chuva'],
  'Duas mulheres sob a chuva com céu lilás, uma de óculos e cabelo ruivo cacheado, outra de cabelo preto longo; testas encostadas, roupas molhadas, luz de poste.'
),
(
  'quarto-214', 'Quarto 214',
  'Um hotel no centro, uma porta entreaberta e um casal que gosta de ser observado.',
  'Bruno faz o turno da noite em um hotel antigo do centro. Quando o casal do 214 deixa a porta entreaberta pela terceira noite seguida, ele começa a desconfiar que o convite é para ele.',
  'premium', false, 1, array['hetero', 'voyeur', 'poliamor', 'intensa'],
  array['Turno da noite', 'Porta entreaberta', 'Chave reserva', 'O convite', 'Três', 'Check-out'],
  'Corredor de hotel antigo à noite com luz âmbar; porta entreaberta do quarto 214 deixando escapar luz quente; silhueta de um homem jovem de uniforme olhando, sombras de um casal ao fundo.'
);

insert into public.stories (slug, title, tagline, synopsis, tier, status, featured, premiere_at, total_chapters, cover_brief, cover_alt)
select
  s.slug, s.title, s.tagline, s.synopsis, s.tier, 'published', s.featured,
  c.last_release - make_interval(weeks => s.published - 1),
  6,
  s.cover_brief,
  'Capa de ' || s.title
from seed_stories s cross join seed_clock c;

insert into public.story_tags (story_id, tag_id)
select st.id, t.id
from seed_stories s
join public.stories st on st.slug = s.slug
join public.tags t on t.slug = any (s.tags);

insert into public.chapters (story_id, number, title, publish_at, word_count)
select st.id, n, s.chapter_titles[n], st.premiere_at + make_interval(weeks => n - 1), 0
from seed_stories s
join public.stories st on st.slug = s.slug
cross join generate_series(1, 6) as n;

-- Texto de exemplo.
insert into public.chapter_contents (chapter_id, body)
select c.id,
  case when st.slug = 'depois-da-meia-noite' and c.number = 1 then
$body$O bar já estava quase vazio quando ela entrou. Era passada da meia-noite, São Paulo ainda pulsava lá fora, mas ali dentro o tempo parecia desacelerar. Tinha aquele tipo de luz baixa que faz tudo parecer mais íntimo — os rostos, as conversas, as possibilidades.

Ela escolheu a última mesa, perto da janela, e pediu um drinque sem olhar o cardápio. Minutos depois, notou a outra mulher no balcão: cabelo preso de um jeito despretensioso, uma tatuagem que escapava da alça da blusa e um sorriso fácil com o barman.

Quando os olhares se cruzaram, foi rápido, mas o suficiente. Algo ali se acendeu — discreto, quase um sussurro — e, de repente, a última mesa do bar já não parecia tão solitária.

---

— Essa mesa costuma ser minha — disse a desconhecida, já puxando a cadeira, o copo suado entre os dedos.

— Então hoje você vai ter que dividir.

Ela riu, e foi a primeira vez em semanas que uma risada pareceu um convite.$body$
  else
    format(
$tpl$*%s* — capítulo %s de %s.

Este é um texto de exemplo para desenvolvimento. O capítulo definitivo, com 800 a 1.200 palavras, será escrito e revisado pela equipe editorial antes da estreia da temporada.

%s

A noite avançava devagar, e cada gesto parecia carregar mais do que dizia. Havia uma pergunta suspensa no ar, e nenhuma das duas pessoas tinha pressa de respondê-la.

---

Quando finalmente o silêncio se quebrou, foi com uma risada baixa, cúmplice — e com a certeza de que o próximo capítulo seria diferente de tudo até ali.$tpl$,
      c.title, c.number, st.total_chapters, st.synopsis
    )
  end
from public.chapters c
join public.stories st on st.id = c.story_id;

update public.chapters c
set word_count = array_length(regexp_split_to_array(trim(cc.body), '\s+'), 1)
from public.chapter_contents cc
where cc.chapter_id = c.id;

drop table seed_stories;
drop table seed_clock;
