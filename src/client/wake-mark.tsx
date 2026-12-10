import { GitHubMark, LinearMark, SlackMark } from "./BrandMarks.js";
import { Icon } from "./icons.js";

/**
 * What woke a crew mate, as a small mark (teammate-checkins.ts wakeMarkOf): GitHub's, a page's globe, a folder's arrow down, an
 * email, a calendar's clock, any other app's plug. Light enough for the chat's "Woke on · …" label; the Wakes on page puts the
 * app's own logo in its rows where it knows it.
 */
export function WakeMark({ mark, size = 12 }: { mark: string; size?: number }) {
  if (mark === "github") return <GitHubMark size={size} />;
  if (mark === "linear") return <LinearMark size={size} />;
  if (mark === "slack") return <SlackMark size={size} />;
  return <Icon name={mark === "page" ? "globe" : mark === "folder" ? "download" : mark === "app:email" ? "mail" : mark === "app:event" ? "clock" : "plug"} size={size} />;
}
