import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

// Site aberto: só o que é pessoal ou pago pede conta; o 18+ nunca redireciona (é modal do front).
const SESSION = "better-auth.session_token=abc.def";
const call = (path: string, cookie = "") =>
  proxy(new NextRequest(`http://localhost:3100${path}`, { headers: cookie ? { cookie } : {} }));
const location = (res: Response) => (res.headers.get("location") ? new URL(res.headers.get("location")!) : null);

describe("proxy (site aberto)", () => {
  it.each(["/", "/historia/x", "/ler/x", "/buscar?q=a", "/categoria/c", "/serie/s", "/personagem/p", "/termos", "/offline", "/entrar", "/cadastro", "/maiores", "/api/auth/get-session", "/media/covers/a.webp"])(
    "visitante acessa %s sem redirecionar (inclusive sem cookie de 18+)",
    async (path) => {
      const res = await call(path);
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it.each(["/leituras", "/biblioteca", "/conta", "/assinatura", "/assinatura/fake-checkout", "/prazer-guiado", "/admin", "/admin/historias/1"])(
    "visitante em %s volta à home com o pop-up de login e o caminho em next",
    async (path) => {
      const res = await call(`${path}?a=1`);
      expect(res.status).toBe(307);
      const loc = location(res)!;
      expect(loc.pathname).toBe("/");
      expect(loc.searchParams.get("entrar")).toBe("1");
      expect(loc.searchParams.get("next")).toBe(`${path}?a=1`);
    },
  );

  it("não confunde prefixos parecidos (/contas, /administrador) com áreas protegidas", async () => {
    expect((await call("/contas")).status).toBe(200);
    expect((await call("/administrador")).status).toBe(200);
  });

  it("/descobrir redireciona (308) para a home, mantendo a busca", async () => {
    const res = await call("/descobrir?tags=a,b");
    expect(res.status).toBe(308);
    const loc = location(res)!;
    expect(loc.pathname).toBe("/");
    expect(loc.search).toBe("?tags=a,b");
  });

  it("logada: a home não redireciona; áreas pessoais passam; /entrar e /cadastro voltam à home (ou a next seguro)", async () => {
    expect((await call("/", SESSION)).status).toBe(200);
    expect((await call("/conta", SESSION)).status).toBe(200);
    expect(location(await call("/entrar", SESSION))!.pathname).toBe("/");
    expect(location(await call("/cadastro?next=/historia/x", SESSION))!.pathname).toBe("/historia/x");
    expect(location(await call("/entrar?next=//evil.com", SESSION))!.pathname).toBe("/");
    expect(location(await call("/entrar?next=/%5Cevil.com", SESSION))!.pathname).toBe("/");
  });

  it("sessão expirada: /entrar?sessao=expirada abre mesmo com cookie (sem loop)", async () => {
    expect((await call("/entrar?sessao=expirada", SESSION)).status).toBe(200);
  });

  it("o cabeçalho x-entrelinhas-path é do proxy: valor forjado pelo cliente é sobrescrito", async () => {
    const res = await proxy(new NextRequest("http://localhost:3100/historia/x?q=1", { headers: { "x-entrelinhas-path": "/admin" } }));
    expect(res.headers.get("x-middleware-request-x-entrelinhas-path")).toBe("/historia/x?q=1");
  });
});
