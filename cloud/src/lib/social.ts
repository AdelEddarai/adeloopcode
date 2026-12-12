/**
 * Which social sign-in providers are actually configured, from env.
 *
 * Better Auth only *warns* when a provider's clientId is empty and still
 * registers it — the sign-in request then 500s when building the authorize
 * URL. So: register a provider only when BOTH its id and secret are set,
 * and let the sign-in page show buttons only for registered providers.
 * Email+password always works without any of this.
 */

export type SocialProviderId = "github" | "google";

export interface SocialEnv {
  // Index signature so `process.env` (a plain string dict) is assignable —
  // without it this all-optional interface is a TS "weak type" and the
  // default `= process.env` fails to compile.
  [key: string]: string | undefined;
  GITHUB_CLIENT_ID?: string;
  GITHUB_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

export interface SocialProviderConfig {
  clientId: string;
  clientSecret: string;
  /** Extra OAuth scopes (GitHub only: "repo", so the token can also work as this computer's git login). */
  scope?: string[];
}

export interface SocialProvidersConfig {
  github?: SocialProviderConfig;
  google?: SocialProviderConfig;
}

const configured = (id?: string, secret?: string): SocialProviderConfig | undefined => {
  const clientId = (id ?? "").trim();
  const clientSecret = (secret ?? "").trim();
  return clientId && clientSecret ? { clientId, clientSecret } : undefined;
};

/** The `socialProviders` option for betterAuth: only fully-configured providers. */
export function socialProvidersFromEnv(env: SocialEnv = process.env): SocialProvidersConfig {
  const gh = configured(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET);
  const github = gh ? { ...gh, scope: ["repo"] } : undefined;
  const google = configured(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
  return {
    ...(github ? { github } : {}),
    ...(google ? { google } : {}),
  };
}

/** Provider ids the sign-in page may show buttons for (same rule as above). */
export function enabledSocialProviders(env: SocialEnv = process.env): SocialProviderId[] {
  const out: SocialProviderId[] = [];
  if (configured(env.GITHUB_CLIENT_ID, env.GITHUB_CLIENT_SECRET)) out.push("github");
  if (configured(env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET)) out.push("google");
  return out;
}
