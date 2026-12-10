/**
 * The tag a task sent from the ⌘⇧Space box carries for what you were on (beside.ts withSeen writes it), read back apart from the
 * rest of beside.ts: the box's send (client/quick-send.ts) is on the first screen, and importing it from beside.ts put all of
 * beside.ts's rules (10 KB) in the first load with it.
 */

/** A message sent with what you were on: your words, and the one line saying what it was ("Terminal · edge · npm test"). */
export function splitSeen(text: string): { text: string; about: string } | null {
  const m = /\n*<what-i-was-on(?: about="([^"]*)")?>[\s\S]*?<\/what-i-was-on>\s*$/.exec(text);
  return m ? { text: text.slice(0, m.index).trimEnd(), about: m[1] ?? "" } : null;
}
