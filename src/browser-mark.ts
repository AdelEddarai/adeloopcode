/**
 * The two things the chat needs to know of a crew mate's browsing before anything of its screen loads (client/Activity.tsx): which
 * calls are Friday's `browser`, and the start of an answer that asks the person to sign in (browser-screen.ts askSignIn). Apart
 * from browser-screen.ts and browser-steps.ts so the session screen's first load carries these two lines, not them.
 */

/** The start of a sign-in ask's answer: the chat draws its card under the reply it came in (MateScreen.tsx SignInCard). */
export const SIGN_IN_MARK = "Sign-in needed:";

/** A `browser` call by any of its names: Claude Code's mcp__friday__browser, Codex's friday.browser, an own model's browser. */
export const isBrowserTool = (name: string): boolean => /(?:^|__|\.|\/)browser$/i.test(name);
