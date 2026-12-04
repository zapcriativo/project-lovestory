// Texto livre vindo de URL/formulário antes de ir ao SQL. O Postgres recusa o caractere NUL (\0) em `text`
// (vira 500); os demais caracteres de controle nunca fazem sentido em busca ou slug.

/** Remove NUL e outros caracteres de controle (C0 e DEL), mantendo tab/quebra de linha como espaço. */
export function stripControlChars(value: string): string {
  return value.replace(/[\t\n\r]+/g, " ").replace(/[\u0000-\u001f\u007f]/g, "");
}
