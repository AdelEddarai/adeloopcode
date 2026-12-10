import { createAuthClient } from "better-auth/react";

/** Browser-side auth client (sign in/up/out, session hook). */
export const authClient = createAuthClient();

export const { signIn, signUp, signOut, useSession } = authClient;
