import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

/** Better Auth endpoints: /api/auth/* (sign-in, sign-out, session, callbacks). */
export const { GET, POST } = toNextJsHandler(auth.handler);
