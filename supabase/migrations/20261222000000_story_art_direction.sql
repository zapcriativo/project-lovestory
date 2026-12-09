-- Paleta / direção de arte da história (dez/2026).
-- As ilustrações (capa, cena, modo ouvir, íntimas) continuam em aquarela, mas cada história tem a sua paleta, derivada
-- do lugar e do clima da bíblia (ex.: Santos = azuis de maresia e ferrugem), em vez do vinho/ameixa/âmbar fixo. O texto
-- (inglês, uma frase) fica aqui para que a capa regerada no admin e as imagens geradas depois usem a MESMA paleta, e para
-- reaproveitá-la nas partes seguintes de uma série (campo opcional "Paleta/direção de arte" do Gerar com IA).
-- Nulo = história antiga: as imagens novas caem na paleta antiga. Nenhuma regra de acesso muda; a RLS de `stories` já cobre a coluna.
alter table public.stories add column art_direction text check (art_direction is null or length(art_direction) <= 600);
