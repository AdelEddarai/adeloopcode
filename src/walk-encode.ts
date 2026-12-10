/**
 * A walk's frames made into its video, GIF and failing still (walk-run.ts), by either recorder: the frames handed to a page that runs
 * clip-walk.ts encodeScript, made more lightly when the video comes out too heavy, as the proof clips' recorders do.
 */
import { encodeScript, GIF_MAX_BYTES, gifTries, type ClipBeat } from "./clip-walk.js";
import { fastStartMp4 } from "./mp4-faststart.js";
import { CLIP, webmWithDuration } from "./preview-check.js";

export interface Encoded {
  data?: string;
  mp4?: string;
  gif?: string;
  still?: string;
  error?: string;
}

/** `run` runs a script in the page that makes it (an isolated world of the walked page, or a blank page of its own). */
export async function encodeWalk(run: (js: string) => Promise<unknown>, frames: readonly [number, string][], o: { width: number; height: number; durationMs: number; beats: ClipBeat[]; still?: number; mp4?: boolean; gif?: boolean }): Promise<Encoded> {
  if (!frames.length) return { error: "The page drew nothing to record." };
  let gif: string | undefined;
  let still: string | undefined;
  for (const bitrate of [2_500_000, 1_200_000, 600_000]) {
    await run("window.__fridayClip = []; 0");
    for (let i = 0; i < frames.length; i += 20) await run(`window.__fridayClip.push(...${JSON.stringify(frames.slice(i, i + 20))}); 0`);
    const first = gif === undefined;
    const out = (await run(encodeScript({ width: o.width, height: o.height, durationMs: o.durationMs, fps: CLIP.fps, bitrate, beats: o.beats, ...(o.mp4 ? { mp4: true } : {}), ...(first && o.gif ? { gif: { tries: gifTries(o.width, o.height), maxBytes: GIF_MAX_BYTES } } : {}), ...(first && o.still !== undefined ? { still: o.still } : {}) }))) as { data?: string; gif?: string; mp4?: string; still?: string; error?: string } | null;
    if (first) {
      gif = out?.gif ?? "";
      still = out?.still;
    }
    if (!out?.data) return { error: out?.error || "The walk's video couldn't be made." };
    if ((out.data.length * 3) / 4 > CLIP.maxBytes && bitrate !== 600_000) continue;
    const data = Buffer.from(webmWithDuration(Buffer.from(out.data, "base64"), o.durationMs)).toString("base64");
    const mp4 = out.mp4 ? Buffer.from(fastStartMp4(Buffer.from(out.mp4, "base64"))).toString("base64") : undefined;
    return { data, ...(gif ? { gif } : {}), ...(mp4 ? { mp4 } : {}), ...(still ? { still } : {}) };
  }
  return { error: "The walk's video couldn't be made." };
}
