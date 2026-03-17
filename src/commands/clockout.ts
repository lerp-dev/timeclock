import { SlackResponse } from "../types";
import { getOpenEntry, closeEntry, getSetting } from "../db/queries";
import { formatTime, formatDuration } from "../lib/time";

export async function handleClockOut(
  db: D1Database,
  text: string,
  token: string
): Promise<SlackResponse> {
  const entry = await getOpenEntry(db);

  if (!entry) {
    return {
      response_type: "ephemeral",
      text: "You're not clocked in.",
    };
  }

  const now = Math.floor(Date.now() / 1000);
  await closeEntry(db, entry.id, now);

  const timezone =
    (await getSetting(db, "timezone")) ?? "America/New_York";

  const startTime = formatTime(entry.started_at, timezone);
  const endTime = formatTime(now, timezone);
  const duration = formatDuration(now - entry.started_at);

  return {
    response_type: "in_channel",
    text: `Clocked out: *${entry.message}*\n${startTime} \u2013 ${endTime} (${duration})`,
  };
}
