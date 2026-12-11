/**
 * Cookie do 18+ (httpOnly, 30 dias). Site aberto: ele NÃO bloqueia mais nenhuma rota; quem o lê é o front (Server Component
 * via `ageGateConfirmed()` em lib/age-gate.ts) para decidir se mostra o modal de maioridade. Robôs recebem o HTML normal.
 */
export const AGE_GATE_COOKIE = "entrelinhas_18";
/** Cabeçalho de REQUISIÇÃO posto pelo proxy com o caminho pedido (pathname + busca), lido por requireViewer para o `next` do login. */
export const PATH_HEADER = "x-entrelinhas-path";
export const SAO_PAULO_TZ = "America/Sao_Paulo";
/** Cookie com o idioma escolhido (legível no navegador; o servidor também grava `profiles.locale` quando há sessão). */
export const LANG_COOKIE = "entrelinhas_lang";
/** Idioma padrão do catálogo (o original de tudo que existia antes dos idiomas; não pode ser desativado). */
export const DEFAULT_LANGUAGE = "pt-BR";
