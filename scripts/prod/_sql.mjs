// Mini-"psql" para aplicar arquivos .sql por Node (sem precisar do binário psql):
//  - divide em comandos respeitando '...', "...", $tag$...$tag$, -- e /* */;
//  - cada comando roda em autocommit (como `psql -f`), exceto o que o próprio arquivo envolve em begin/commit;
//  - suporta variáveis :'nome' (literal entre aspas) e `\gexec` (executa cada linha devolvida pelo select).
import fs from "node:fs";

export function splitSql(text) {
  const out = [];
  let cur = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    const two = text.slice(i, i + 2);
    if (two === "--") {
      const e = text.indexOf("\n", i);
      const stop = e === -1 ? n : e;
      cur += text.slice(i, stop);
      i = stop;
    } else if (two === "/*") {
      const e = text.indexOf("*/", i + 2);
      const stop = e === -1 ? n : e + 2;
      cur += text.slice(i, stop);
      i = stop;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (text[j] === c) {
          if (text[j + 1] === c) j += 2;
          else break;
        } else if (c === "'" && text[j] === "\\" && /E$/i.test(cur.slice(-1)) ) {
          j += 2;
        } else j++;
      }
      cur += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(text.slice(i, i + 64));
      if (m) {
        const tag = m[0];
        const e = text.indexOf(tag, i + tag.length);
        const stop = e === -1 ? n : e + tag.length;
        cur += text.slice(i, stop);
        i = stop;
      } else {
        cur += c;
        i++;
      }
    } else if (c === "\\" && /^\\gexec\b/.test(text.slice(i, i + 8))) {
      out.push({ sql: cur.trim(), gexec: true });
      cur = "";
      i += 6;
    } else if (c === ";") {
      out.push({ sql: cur.trim(), gexec: false });
      cur = "";
      i++;
    } else {
      cur += c;
      i++;
    }
  }
  if (cur.trim()) out.push({ sql: cur.trim(), gexec: false });
  // descarta comandos que são só comentário
  return out.filter((s) => s.sql.replace(/--[^\n]*/g, "").replace(/\/\*[\s\S]*?\*\//g, "").trim());
}

const lit = (v) => `'${String(v).replace(/'/g, "''")}'`;

/** Aplica o texto SQL. `vars` substitui :'nome'. `skip(stmtSql)` pode pular comandos. Devolve quantos comandos rodou. */
export async function runSql(client, text, { vars = {}, skip } = {}) {
  let ran = 0;
  for (const st of splitSql(text)) {
    let sql = st.sql.replace(/:'(\w+)'/g, (_, k) => {
      if (!(k in vars)) throw new Error(`variável SQL ausente: ${k}`);
      return lit(vars[k]);
    });
    if (skip?.(sql)) continue;
    const res = await client.query(sql);
    ran++;
    if (st.gexec) {
      for (const row of res.rows) {
        const stmt = Object.values(row)[0];
        if (stmt && !(skip?.(stmt))) {
          await client.query(stmt);
          ran++;
        }
      }
    }
  }
  return ran;
}

export const readSql = (p) => fs.readFileSync(p, "utf8");
