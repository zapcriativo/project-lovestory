-- Seed de desenvolvimento: tags + 6 histórias completas (texto único, sem capítulos) + personagens.
-- Os textos são de exemplo; os definitivos entram pelo admin (ou pelo gerador com IA).
-- Datas relativas a "agora": 5 histórias já lançadas e 1 agendada (invisível para leitoras até a data).
-- "Verão em Ubatuba" é a grátis do mês corrente (Brasília); "Entre cidades" foi a grátis do mês passado.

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

create temporary table seed_stories (
  slug text, title text, tagline text, synopsis text, featured boolean, days_ago int, minutes int,
  tags text[], cover_brief text, a text, b text, opening text
);

insert into seed_stories values
(
  'depois-da-meia-noite', 'Depois da meia-noite',
  'Um encontro improvável em um bar de São Paulo e tudo o que vem depois.',
  'Um encontro improvável em um bar de São Paulo aproxima duas mulheres de mundos diferentes. Entre conversas madrugada adentro, o que era só uma noite ganha contornos de algo muito maior.',
  true, 2, 5, array['safico', 'desconhecidos', 'media'],
  'Duas mulheres no balcão de um bar à meia-noite, janela com luzes de São Paulo; uma de cabelos cacheados escuros e tatuagem floral no ombro, outra loira de cabelo preso e camisa clara; quase se beijam.',
  'Júlia', 'Camille',
  $o$O bar já estava quase vazio quando Júlia entrou. Era passada da meia-noite, São Paulo ainda pulsava lá fora, mas ali dentro o tempo parecia desacelerar. Tinha aquele tipo de luz baixa que faz tudo parecer mais íntimo — os rostos, as conversas, as possibilidades.

Ela escolheu a última mesa, perto da janela, e pediu um drinque sem olhar o cardápio. Minutos depois, notou a outra mulher no balcão: cabelo preso de um jeito despretensioso, uma camisa clara e um sorriso fácil com o barman.

— Essa mesa costuma ser minha — disse Camille, já puxando a cadeira, o copo suado entre os dedos.

— Então hoje você vai ter que dividir — respondeu Júlia.$o$
),
(
  'verao-em-ubatuba', 'Verão em Ubatuba',
  'Uma casa de praia emprestada, um vizinho que toca violão e um verão que não devia acabar.',
  'Lia foi para Ubatuba para terminar a tese e esquecer um noivado desfeito. Não contava com Caio, o vizinho que conserta pranchas de dia e toca violão no deck à noite.',
  false, 9, 10, array['hetero', 'casal', 'leve'],
  'Casal no deck de uma casa de praia ao pôr do sol; mulher negra de cabelos crespos e vestido leve, homem de pele morena abraçando-a por trás; céu rosado e âmbar.',
  'Lia', 'Caio',
  $o$A chave estava debaixo do vaso, como a amiga tinha prometido. Lia abriu a porta da casa de praia com a mala numa mão e a tese inteira na outra, impressa, porque não confiava mais em nada que pudesse sumir com um clique.

Do deck vizinho vinha um violão desafinado e uma voz que não se importava nem um pouco com isso.$o$
),
(
  'entre-cidades', 'Entre cidades',
  'Rio e Lisboa, dois fusos e uma vontade que não cabe na tela do celular.',
  'Rafael e Tomás se conheceram em um congresso no Rio e passaram três dias inseparáveis. Agora um oceano os separa — e cada chamada de vídeo deixa a distância mais difícil de suportar.',
  false, 20, 15, array['gay', 'reencontro', 'media'],
  'Dois homens numa rua de prédios antigos ao entardecer, um de cabelo escuro cacheado e jaqueta, outro loiro platinado de camisa preta, rostos muito próximos.',
  'Rafael', 'Tomás',
  $o$Três dias no Rio tinham sido suficientes para Rafael esquecer o próprio fuso horário. Agora, em Lisboa, Tomás atendia a chamada de vídeo com o cabelo ainda molhado e a luz da manhã batendo de lado.$o$
),
(
  'a-mesma-chuva', 'A mesma chuva',
  'Dez anos depois, duas ex-namoradas dividem um abrigo durante o temporal.',
  'Helena e Marina não se falam há dez anos. Um temporal em Curitiba as obriga a dividir um abrigo de ônibus — e depois, um apartamento sem luz cheio de lembranças. O apartamento é de Lia, amiga em comum das duas.',
  false, 35, 20, array['lesbico', 'reencontro', 'intensa'],
  'Duas mulheres sob a chuva com céu lilás, uma de óculos e cabelo ruivo cacheado, outra de cabelo preto longo; testas encostadas, roupas molhadas, luz de poste.',
  'Helena', 'Marina',
  $o$A chuva começou do jeito que começam as coisas em Curitiba: sem aviso e sem pedir desculpas. Helena correu para o abrigo de ônibus segurando a pasta sobre a cabeça e só percebeu quem estava ali dentro quando já era tarde demais para fingir que não tinha visto.$o$
),
(
  'quarto-214', 'Quarto 214',
  'Um hotel no centro, uma porta entreaberta e um casal que gosta de ser observado.',
  'Bruno faz o turno da noite em um hotel antigo do centro. Quando o casal do 214 deixa a porta entreaberta pela terceira noite seguida, ele começa a desconfiar que o convite é para ele.',
  false, 50, 30, array['hetero', 'voyeur', 'poliamor', 'intensa'],
  'Corredor de hotel antigo à noite com luz âmbar; porta entreaberta do quarto 214 deixando escapar luz quente; silhueta de um homem jovem de uniforme olhando, sombras de um casal ao fundo.',
  'Bruno', 'Nina',
  $o$O turno da noite tinha regras que ninguém escrevia. Bruno aprendeu a primeira delas na segunda semana: o que acontece depois da meia-noite no terceiro andar não chega à recepção. Mas a porta do 214 estava entreaberta outra vez.$o$
),
(
  'proxima-estacao', 'Próxima estação',
  'Um trem noturno, um desconhecido no vagão-restaurante e uma parada que ninguém planejou.',
  'Agendada: só aparece para as leitoras na data de lançamento.',
  false, -3, 10, array['hetero', 'desconhecidos', 'media'],
  'Vagão-restaurante de trem noturno com luz âmbar, homem de barba e jaqueta olhando pela janela.',
  'Otávio', 'Helena',
  $o$O trem saiu de São Paulo com quarenta minutos de atraso, e Otávio decidiu que isso era um sinal.$o$
);

insert into public.stories (slug, title, tagline, synopsis, status, featured, publish_at, target_minutes, cover_brief, cover_alt)
select s.slug, s.title, s.tagline, s.synopsis, 'published', s.featured,
  date_trunc('hour', now()) - make_interval(days => s.days_ago),
  s.minutes, s.cover_brief, 'Capa de ' || s.title
from seed_stories s;

insert into public.story_tags (story_id, tag_id)
select st.id, t.id
from seed_stories s
join public.stories st on st.slug = s.slug
join public.tags t on t.slug = any (s.tags);

-- Texto único de exemplo (a amostra grátis e a contagem de palavras são calculadas pelo banco).
insert into public.story_contents (story_id, body)
select st.id, format(
$tpl$%1$s

A noite avançava devagar, e cada gesto parecia carregar mais do que dizia. Havia uma pergunta suspensa no ar, e nenhuma das duas pessoas tinha pressa de respondê-la.

— Você sempre faz isso? — perguntou %2$s, com um meio sorriso.

— Isso o quê?

— Olhar como se já soubesse a resposta.

%3$s riu baixo e desviou os olhos, mas só por um instante. Quando voltou a encarar %2$s, já não havia nenhuma pressa no olhar — só uma curiosidade que tinha cheiro de risco.

Este é um texto de exemplo para desenvolvimento. A história definitiva, completa e revisada, entra pelo admin antes do lançamento; aqui ela só precisa ter parágrafos suficientes para a amostra grátis cortar em algum lugar perto de um quarto do texto.

---

Mais tarde, quando a cidade já tinha baixado o volume, os dois corpos encontraram o próprio ritmo. Não houve pressa nem promessa: houve um "posso?" sussurrado e um "pode" que veio antes de a pergunta terminar.

— Fica mais um pouco — pediu %3$s.

— Eu ia pedir a mesma coisa — disse %2$s.

O resto foi silêncio, pele e uma risada abafada no travesseiro. Em algum momento alguém apagou a luz, e ninguém se lembrou de quem tinha sido.

---

De manhã, a luz entrou pela fresta da cortina sem pedir licença. %2$s acordou primeiro e ficou olhando o teto, tentando decidir se aquilo tinha sido o fim de alguma coisa ou o começo.

— Bom dia — murmurou %3$s, ainda de olhos fechados.

— Bom dia. Café?

— Café. E depois a gente vê o resto.

E foi assim, sem plano nenhum, que aquela noite virou só a primeira página.$tpl$,
  s.opening, s.a, s.b
)
from seed_stories s
join public.stories st on st.slug = s.slug;

-- Grátis do mês: Verão em Ubatuba no mês corrente (Brasília); Entre cidades foi a do mês passado (só histórico).
insert into public.monthly_free_stories (story_id, starts_at, ends_at)
select st.id,
  (date_trunc('month', now() at time zone 'America/Sao_Paulo') + make_interval(months => m.offset_months)) at time zone 'America/Sao_Paulo',
  (date_trunc('month', now() at time zone 'America/Sao_Paulo') + make_interval(months => m.offset_months + 1)) at time zone 'America/Sao_Paulo'
from (values ('verao-em-ubatuba', 0), ('entre-cidades', -1)) as m(slug, offset_months)
join public.stories st on st.slug = m.slug;

-------------------------------------------------------------------------------
-- Personagens (sem fotos: o front mostra iniciais). Origens: BR, PT, FR.
-- Crossover: Lia (Verão em Ubatuba) também aparece em A mesma chuva, com Helena & Marina.
-- Helena e Marina existem sozinhas e como casal; filtrar por elas inclui as histórias do casal.
-- "Otávio" é publicado mas só está numa história agendada e "Nina" é rascunho: ambos ficam invisíveis para leitoras.
-------------------------------------------------------------------------------
insert into public.characters (slug, name, kind, origin_country, age, bio, personality, visual, status, sort_order) values
  ('lia', 'Lia', 'individual', 'BR', 29,
   'Doutoranda de Campinas que foge para o litoral para terminar a tese. Sorri fácil, desconfia de promessas.',
   'Racional por fora, impulsiva por dentro. Terminou um noivado recente e evita se apegar.',
   'Black woman, late 20s, voluminous curly black hair, warm brown skin, light summer dresses, expressive eyes', 'published', 10),
  ('caio', 'Caio', 'individual', 'BR', 31,
   'Conserta pranchas de dia e toca violão no deck à noite. Nunca saiu de Ubatuba e não pensa em sair.',
   'Calmo, observador e direto. Tem medo de ser só um verão na vida de alguém.',
   'Man, early 30s, tanned olive skin, short dark wavy hair, light stubble, linen shirt, strong hands', 'published', 20),
  ('rafael', 'Rafael', 'individual', 'BR', 32,
   'Carioca, consultor em transporte. Viaja muito e chega a todo lugar com meia hora de atraso e um sorriso.',
   'Charmoso, falante e inseguro quando o assunto é ficar. Faz piada para fugir de conversas sérias.',
   'Man, early 30s, curly dark hair, olive skin, denim jacket over white t-shirt, easy smile', 'published', 30),
  ('tomas', 'Tomás', 'individual', 'PT', 30,
   'Lisboeta, arquiteto de interiores. Conheceu Rafael num congresso no Rio e ainda não sabe o que fazer com isso.',
   'Reservado e atento aos detalhes. Cuida demais dos outros e esquece de pedir o que quer.',
   'Man, 30, platinum blond hair, fair skin, black shirt, calm gray eyes', 'published', 40),
  ('helena', 'Helena', 'individual', 'BR', 34,
   'Curitibana, advogada trabalhista. Ruiva, de óculos e com um humor seco que esconde saudade.',
   'Controlada e orgulhosa. Guarda mágoa por dez anos e não admite.',
   'Woman, mid 30s, red curly hair, round glasses, pale freckled skin, wool cardigan', 'published', 50),
  ('marina', 'Marina', 'individual', 'BR', 33,
   'Fotógrafa de viagens que voltou a Curitiba depois de uma década fora. Ainda carrega a chave do antigo apartamento.',
   'Espontânea, afetuosa e evasiva sobre o passado. Foge quando fica difícil.',
   'Woman, early 30s, long straight black hair, olive skin, dark eyes, rain jacket', 'published', 60),
  ('julia', 'Júlia', 'individual', 'BR', 28,
   'Paulistana, ilustradora. Tem uma tatuagem floral no ombro e uma mania de escolher sempre a última mesa.',
   'Curiosa, bem-humorada e corajosa nas pequenas coisas. Aprendeu a não esperar nada de uma noite.',
   'Woman, late 20s, dark curly hair, floral tattoo on the shoulder, tank top, warm smile', 'published', 70),
  ('camille', 'Camille', 'individual', 'FR', 31,
   'Francesa vivendo em São Paulo, sommelière. Fala português com sotaque e ri de si mesma quando erra.',
   'Elegante, independente e direta. Gosta de começar as coisas sem saber como terminam.',
   'Woman, early 30s, blonde hair in a loose bun, light linen shirt, pale skin, elegant', 'published', 80),
  ('bruno', 'Bruno', 'individual', 'BR', 27,
   'Faz o turno da noite num hotel antigo do centro. Vê tudo e comenta quase nada.',
   'Discreto, curioso e reprimido. Descobre que também sabe querer.',
   'Man, 27, short dark hair, light brown skin, hotel uniform with loosened tie, tired kind eyes', 'published', 90),
  ('otavio', 'Otávio', 'individual', 'BR', 36,
   'Personagem publicado, mas só numa história agendada: não deve aparecer para leitoras.',
   'Usado para testar a regra de visibilidade.', 'Man, mid 30s, beard, dark hair, casual jacket', 'published', 100),
  ('nina', 'Nina', 'individual', 'BR', 26,
   'Rascunho em revisão: só o admin enxerga.',
   'Usada para testar a regra de rascunho.', 'Woman, mid 20s, short bleached hair, silver earrings', 'draft', 110);

insert into public.characters (slug, name, kind, origin_country, age, bio, personality, visual, status, sort_order) values
  ('helena-e-marina', 'Helena & Marina', 'couple', null, null,
   'Ex-namoradas que se reencontraram depois de dez anos, sob um temporal em Curitiba.',
   'Casal de ex que reaprende a se falar: orgulho de um lado, fuga do outro.',
   'Two women: Helena has red curly hair and round glasses; Marina has long straight black hair and olive skin', 'published', 45);

insert into public.character_members (couple_id, member_id)
select c.id, m.id from public.characters c join public.characters m on m.slug in ('helena', 'marina') where c.slug = 'helena-e-marina';

insert into public.story_characters (story_id, character_id, role)
select s.id, c.id, v.role
from (values
  ('depois-da-meia-noite', 'julia', 'protagonist'),
  ('depois-da-meia-noite', 'camille', 'protagonist'),
  ('verao-em-ubatuba', 'lia', 'protagonist'),
  ('verao-em-ubatuba', 'caio', 'protagonist'),
  ('entre-cidades', 'rafael', 'protagonist'),
  ('entre-cidades', 'tomas', 'protagonist'),
  ('a-mesma-chuva', 'helena-e-marina', 'protagonist'),
  ('a-mesma-chuva', 'lia', 'supporting'),
  ('quarto-214', 'bruno', 'protagonist'),
  ('quarto-214', 'nina', 'supporting'),
  ('proxima-estacao', 'otavio', 'protagonist')
) as v(story_slug, char_slug, role)
join public.stories s on s.slug = v.story_slug
join public.characters c on c.slug = v.char_slug;

drop table seed_stories;
