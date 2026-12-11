import "server-only";
import { cookies } from "next/headers";
import { AGE_GATE_COOKIE } from "@/lib/constants";

/**
 * Portão de 18+ (autodeclarado): é um MODAL do front, nunca um redirecionamento (o site é aberto e robôs recebem o HTML
 * normal). O cookie é httpOnly, então só o servidor o lê: use isto num Server Component/layout e passe o booleano ao modal.
 * Contas logadas já confirmaram a maioridade no cadastro; o modal só vale para visitantes.
 */
export async function ageGateConfirmed(): Promise<boolean> {
  return Boolean((await cookies()).get(AGE_GATE_COOKIE));
}

/** Grava o cookie de 18+ (30 dias). Chamado só pelas actions de auth. */
export async function rememberAgeGate(): Promise<void> {
  (await cookies()).set(AGE_GATE_COOKIE, "1", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 60 * 60 * 24 * 30,
    path: "/",
  });
}
