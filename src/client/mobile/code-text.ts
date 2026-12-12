/**
 * Splitting a chat message around its fenced code blocks (```lang … ```), so
 * the phone shell can draw code as code — mono block, language label, copy —
 * and the words around it as words. Pure, so the split is testable; an
 * unclosed fence runs to the end of the message, as readers draw it.
 */
export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "code"; lang: string; text: string };

const FENCE = /^```(.*)$/;

export function splitFences(text: string): TextPart[] {
  if (!text) return [];
  const parts: TextPart[] = [];
  let buf: string[] = [];
  let lang: string | null = null;
  const flushText = () => {
    const t = buf.join("\n").replace(/^\n+/, "").replace(/\n+$/, "");
    if (t.trim()) parts.push({ kind: "text", text: t });
    buf = [];
  };
  const flushCode = () => {
    parts.push({ kind: "code", lang: lang ?? "", text: buf.join("\n") });
    buf = [];
    lang = null;
  };
  for (const line of text.split("\n")) {
    const m = FENCE.exec(line.trim());
    if (m) {
      if (lang === null) {
        flushText();
        lang = m[1]!.trim().slice(0, 24);
      } else {
        flushCode();
      }
      continue;
    }
    buf.push(line);
  }
  if (lang === null) flushText();
  else flushCode();
  return parts.length ? parts : [{ kind: "text", text }];
}
