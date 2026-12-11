-- Seed de desenvolvimento: só configuração (tags). Sem histórias nem personagens de amostra:
-- o catálogo nasce pelo gerador com IA (/admin/gerar) ou pelo admin.
-- Testes (pgTAP em supabase/tests/, scripts/check-storage.mjs) criam e apagam os próprios dados.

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
  ('menage', 'Ménage', 'style', 25),
  ('leve', 'Leve', 'intensity', 30),
  ('media', 'Média', 'intensity', 31),
  ('intensa', 'Intensa', 'intensity', 32);
