import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { memoryAdapter } from "better-auth/adapters/memory";
import { nextCookies } from "better-auth/next-js";
import { db } from "./db";
import * as schema from "./schema";

/**
 * ACode Cloud auth (Better Auth).
 * - With DATABASE_URL (Supabase Postgres): persistent users/sessions via Drizzle
 *   using the hand-generated tables in ./schema.ts (migrations pending — see README.md).
 * - Without it: in-memory adapter so the skeleton runs locally with no setup.
 * Social buttons need GITHUB_/GOOGLE_ env vars; email+password always works.
 */
export const auth = betterAuth({
  database: db
    ? drizzleAdapter(db, { provider: "pg", schema })
    : memoryAdapter({}),
  emailAndPassword: {
    enabled: true,
    // Dev only: mail delivery (Resend/SMTP) is a later deploy step. In
    // production this logs NOTHING usable — wire a real mailer before
    // offering reset links (see README.md).
    sendResetPassword: async ({ user, url }) => {
      if (process.env.NODE_ENV === "production") {
        console.warn(`[auth] password reset requested for ${user.email} (no mailer configured)`);
      } else {
        console.info(`[auth:dev] password reset for ${user.email}: ${url}`);
      }
    },
  },
  // Set ACODE_COOKIE_DOMAIN=.acode.example in production so the session
  // cookie is sent to the app subdomain too (the proxy forwards it to
  // /api/auth/get-session). Unset locally: host-only cookie on localhost.
  advanced: process.env.ACODE_COOKIE_DOMAIN
    ? {
        crossSubDomainCookies: {
          enabled: true,
          domain: process.env.ACODE_COOKIE_DOMAIN,
        },
      }
    : undefined,
  socialProviders: {
    github: {
      clientId: process.env.GITHUB_CLIENT_ID ?? "",
      clientSecret: process.env.GITHUB_CLIENT_SECRET ?? "",
    },
    google: {
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
    },
  },
  databaseHooks: {
    user: {
      create: {
        // Every account gets its ACode profile (plan) at sign-up. DB-mode only;
        // the in-memory fallback has nowhere to keep it.
        after: async (user) => {
          if (!db) return;
          await db
            .insert(schema.profiles)
            .values({ userId: user.id })
            .onConflictDoNothing();
        },
      },
    },
  },
  plugins: [nextCookies()],
});

export type SessionUser = typeof auth.$Infer.Session.user;
