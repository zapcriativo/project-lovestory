/** "Amor em Paraty!" -> "amor-em-paraty" (slug de URL: minúsculas, sem acento, hífen). */
export function slugify(text: string) {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}
