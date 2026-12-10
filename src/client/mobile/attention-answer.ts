/**
 * The body POST /api/sessions/:sid/answer takes (src/app.ts answerRoute), built
 * from one "Needs You" row. Kept apart from the phone shell so the wire format
 * is testable: only permission requests carry an `approval` id, everything else
 * waits for the person to open the session.
 */
export interface AnswerableAsk {
  /** A permission request's id (Attention.approval). */
  approval?: string;
  /** The agent waiting, when it is one. */
  lane?: string;
}

export interface AnswerBody {
  lane?: string;
  id: string;
  approve: boolean;
}

export function answerBody(ask: AnswerableAsk, approve: boolean): AnswerBody | null {
  const id = (ask.approval ?? "").trim();
  if (!id) return null;
  return { ...(ask.lane ? { lane: ask.lane } : {}), id, approve };
}
