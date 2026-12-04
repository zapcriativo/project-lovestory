// Utilitários dos scripts de produção (scripts/prod/*). Credenciais SÓ por variáveis de ambiente do terminal.
// Regras comuns: dry-run por padrão (só escreve com --apply), confirmação digitando o host, recusa de host local
// sem --simulate (e de host remoto COM --simulate), nenhum segredo impresso.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import crypto from "node:crypto";
import pg from "pg";

export const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const LOCAL_HOSTS = ["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0"];
export const isLocalHost = (h) => LOCAL_HOSTS.includes(h) || h.endsWith(".localhost");

export function parseArgs(argv = process.argv.slice(2)) {
  const flags = new Set(argv.filter((a) => a.startsWith("--") && a !== "--"));
  const known = new Set(["--apply", "--dry-run", "--simulate", "--rotate-passwords", "--include-drafts", "--yes-i-know-the-host"]);
  for (const f of flags) if (!known.has(f.split("=")[0])) die(`Opção desconhecida: ${f}`);
  if (flags.has("--apply") && flags.has("--dry-run")) die("Use --apply OU --dry-run, não os dois.");
  return {
    apply: flags.has("--apply"),
    simulate: flags.has("--simulate"),
    rotate: flags.has("--rotate-passwords"),
    includeDrafts: flags.has("--include-drafts"),
  };
}

export function die(msg, code = 2) {
  console.error(`\nERRO: ${msg}`);
  process.exit(code);
}

export function need(name) {
  const v = process.env[name];
  if (!v) die(`Variável de ambiente ${name} não definida (exporte-a no seu terminal; veja docs/deploy.md).`);
  return v;
}

/** URL de conexão (sem imprimir a senha) com a verificação de "local x remoto". Devolve { url, host, db }. */
export function checkTarget(name, urlStr, { simulate, anyDb = false }) {
  let u;
  try {
    u = new URL(urlStr);
  } catch {
    die(`${name} não é uma URL válida (postgres://usuario:senha@host:porta/banco).`);
  }
  const local = isLocalHost(u.hostname);
  if (simulate && !local) die(`${name}: --simulate só vale para host local, mas o host é ${u.hostname}. Remova --simulate para produção.`);
  if (!simulate && local) die(`${name} aponta para um host LOCAL (${u.hostname}). Para produção use o endereço do Railway; para ensaio use --simulate.`);
  const db = u.pathname.replace(/^\//, "");
  if (simulate && !anyDb && db && !db.startsWith("entrelinhas_sim")) die(`${name}: no modo --simulate o banco precisa começar com "entrelinhas_sim" (recusado "${db}" para não tocar no banco de desenvolvimento).`);
  return { url: urlStr, host: u.hostname, port: u.port || "5432", db };
}

/** URL sem senha, para exibir. */
export function redact(urlStr) {
  const u = new URL(urlStr);
  const hadPw = !!u.password;
  u.password = "";
  return hadPw ? u.toString().replace("//" + u.username + "@", "//" + u.username + ":<SENHA>@") : u.toString();
}

/** SSL para scripts: PROD_DATABASE_SSL = require (padrão em host remoto) | verify | disable (padrão local). */
export function sslFor(host) {
  const mode = (process.env.PROD_DATABASE_SSL || (isLocalHost(host) ? "disable" : "require")).toLowerCase();
  if (mode === "disable") return false;
  if (mode === "require") return { rejectUnauthorized: false };
  if (mode === "verify") return { rejectUnauthorized: true };
  die(`PROD_DATABASE_SSL inválida: ${mode} (require, verify ou disable).`);
}

export function stripSslmode(urlStr) {
  const u = new URL(urlStr);
  u.searchParams.delete("sslmode");
  return u.toString();
}

export async function connect(urlStr, { database } = {}) {
  const u = new URL(urlStr);
  if (database) u.pathname = `/${database}`;
  const client = new pg.Client({ connectionString: stripSslmode(u.toString()), ssl: sslFor(u.hostname), connectionTimeoutMillis: 15000 });
  client.on("error", (e) => console.error("[pg]", e.message));
  await client.connect();
  return client;
}

function ask(question, { silent = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: false });
    if (silent && process.stdin.isTTY) {
      // sem eco: liga o modo raw e lê até Enter
      process.stdout.write(question);
      process.stdin.setRawMode(true);
      process.stdin.resume();
      let buf = "";
      const onData = (ch) => {
        const s = ch.toString("utf8");
        for (const c of s) {
          if (c === "\r" || c === "\n") {
            process.stdin.setRawMode(false);
            process.stdin.off("data", onData);
            process.stdout.write("\n");
            rl.close();
            return resolve(buf);
          }
          if (c === "\u0003") process.exit(130);
          if (c === "\u007f") buf = buf.slice(0, -1);
          else buf += c;
        }
      };
      process.stdin.on("data", onData);
      return;
    }
    rl.question(question, (a) => {
      rl.close();
      resolve(a);
    });
  });
}
export const prompt = ask;

/** Pede para digitar o host de destino; só segue se bater. Em dry-run não pergunta. */
export async function confirmHost(host, what) {
  console.log(`\nVai ESCREVER ${what}: ${host}`);
  const a = (await ask(`Digite o host (${host}) para confirmar: `)).trim();
  if (a !== host) die("Confirmação não confere. Nada foi alterado.", 3);
}

export const sha256 = (s) => crypto.createHash("sha256").update(s).digest("hex");

export function randomPassword() {
  return crypto.randomBytes(24).toString("base64url"); // 192 bits, só [A-Za-z0-9_-]: seguro em URL
}

/** Pasta de segredos FORA do repositório. */
export function secretsDir() {
  const dir = path.resolve(process.env.PROD_SECRETS_DIR || path.join(os.homedir(), ".entrelinhas-prod"));
  if (dir === ROOT || dir.startsWith(ROOT + path.sep)) die("PROD_SECRETS_DIR não pode ficar dentro do repositório.");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

export function banner(title, { apply, simulate }) {
  console.log(`\n=== ${title} — ${apply ? "APLICANDO" : "DRY-RUN (nada é escrito; use --apply)"}${simulate ? " [simulação local]" : ""} ===`);
}
