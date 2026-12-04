import "server-only";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { authPool } from "@/lib/auth-db";
import { trustedIpHeaders } from "@/lib/client-ip";
import { signupsOpen, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { buildSignUpMeta, SignUpRefusal } from "@/lib/auth-errors";

/**
 * Login próprio (Better Auth, e-mail + senha, sessão por cookie). Usuárias ficam em `auth.users`; sessões, contas e
 * limite de tentativas no mesmo schema (`db/auth.sql`). Pool e papel do banco: `lib/auth-db.ts`.
 */
export const auth = betterAuth({
  database: authPool,
  baseURL: process.env.BETTER_AUTH_URL ?? process.env.NEXT_PUBLIC_SITE_URL,
  secret: process.env.BETTER_AUTH_SECRET,
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 8,
    autoSignIn: true,
  },
  rateLimit: { enabled: true, storage: "database", modelName: "rate_limit", fields: { lastRequest: "last_request" }, window: 60, max: 100 },
  // IP do cliente (limite de tentativas e sessão): só de cabeçalho que o proxy confiável sobrescreve. Sem TRUST_PROXY=true a
  // lista é vazia (nada forjável é lido). Detalhes e Vercel: .env.example (TRUST_PROXY / TRUSTED_IP_HEADER).
  advanced: { database: { generateId: "uuid" }, ipAddress: { ipAddressHeaders: trustedIpHeaders() } },
  hooks: {
    // `raw_user_meta_data` só entra no cadastro (validado em databaseHooks.user.create). Pelo endpoint de atualização
    // do perfil (/update-user) ele é recusado: ninguém reescreve a metadata depois de criada a conta.
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/update-user" && ctx.body && typeof ctx.body === "object" && "raw_user_meta_data" in ctx.body) {
        throw new APIError("BAD_REQUEST", { message: "Campo não permitido.", code: "FIELD_NOT_ALLOWED" });
      }
    }),
  },
  user: {
    modelName: "users",
    fields: { emailVerified: "email_verified", createdAt: "created_at", updatedAt: "updated_at" },
    additionalFields: {
      // Vai inteiro para o mesmo INSERT que dispara o gatilho handle_new_user (lê só birth_date, terms_accepted, display_name).
      raw_user_meta_data: { type: "json", required: false, input: true, returned: false, fieldName: "raw_user_meta_data" },
    },
  },
  session: {
    modelName: "session",
    fields: { userId: "user_id", expiresAt: "expires_at", ipAddress: "ip_address", userAgent: "user_agent", createdAt: "created_at", updatedAt: "updated_at" },
  },
  account: {
    modelName: "account",
    fields: {
      userId: "user_id",
      accountId: "account_id",
      providerId: "provider_id",
      accessToken: "access_token",
      refreshToken: "refresh_token",
      idToken: "id_token",
      accessTokenExpiresAt: "access_token_expires_at",
      refreshTokenExpiresAt: "refresh_token_expires_at",
      createdAt: "created_at",
      updatedAt: "updated_at",
    },
  },
  verification: {
    modelName: "verification",
    fields: { expiresAt: "expires_at", createdAt: "created_at", updatedAt: "updated_at" },
  },
  databaseHooks: {
    user: {
      // Defesa em profundidade: qualquer caminho de update descarta a metadata do cadastro.
      update: {
        before: async (user) => {
          const { raw_user_meta_data: _drop, ...rest } = user as Record<string, unknown>;
          void _drop;
          return { data: rest };
        },
      },
      create: {
        before: async (user) => {
          // Bloqueio no servidor: vale também para chamadas diretas a /api/auth/sign-up/email. Login e sessão não passam por aqui.
          if (!signupsOpen()) throw new APIError("FORBIDDEN", { message: SIGNUPS_CLOSED_MESSAGE, code: "SIGNUPS_CLOSED" });
          try {
            const meta = buildSignUpMeta({ name: user.name, meta: (user as Record<string, unknown>).raw_user_meta_data });
            // Substitui o que veio do cliente: nada além das três chaves validadas chega ao banco.
            return { data: { ...user, name: meta.display_name, raw_user_meta_data: meta } };
          } catch (e) {
            if (e instanceof SignUpRefusal) throw new APIError("BAD_REQUEST", { message: e.message, code: `SIGNUP_${e.code.toUpperCase()}` });
            throw e;
          }
        },
      },
    },
  },
  plugins: [nextCookies()],
});
