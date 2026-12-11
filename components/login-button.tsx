"use client";

import Link from "next/link";
import type { ComponentProps, ReactNode } from "react";
import { useAuthDialog } from "@/components/auth-dialogs";

/**
 * Abre o pop-up de login (aba "Entrar", ou "Criar conta" com `tab="signup"`). É um link para /entrar: sem JavaScript
 * leva à página de login; com JavaScript abre o pop-up por cima da página atual. `next`: para onde voltar depois de
 * entrar (padrão: a própria página).
 */
export function LoginButton({
  next,
  tab,
  className,
  children,
  ...rest
}: { next?: string; tab?: "signin" | "signup"; className?: string; children: ReactNode } & Omit<ComponentProps<typeof Link>, "href" | "onClick" | "className" | "children">) {
  const { openLogin } = useAuthDialog();
  const fallback = tab === "signup" ? "/cadastro" : "/entrar";
  return (
    <Link
      {...rest}
      href={next ? `${fallback}?next=${encodeURIComponent(next)}` : fallback}
      prefetch={false}
      className={className}
      onClick={(e) => {
        e.preventDefault();
        openLogin({ next, tab });
      }}
    >
      {children}
    </Link>
  );
}
