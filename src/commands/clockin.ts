import { SlackResponse } from "../types";
import {
  createEntry,
  closeEntry,
  getOpenEntry,
  addTags,
  getSetting,
  getTagsForEntry,
} from "../db/queries";
import { parseTags } from "../lib/tags";
import { formatTime, formatDuration } from "../lib/time";

export async function handleClockIn(
  db: D1Database,
  text: string,
  token: string
): Promise<SlackResponse> {
  if (!text.trim()) {
    return {
      response_type: "ephemeral",
      text: "Please provide a message: `/clockin working on API docs`",
    };
  }

  const { message, tags } = parseTags(text);
  const timezone =
    (await getSetting(db, "timezone")) ?? "America/New_York";
  const now = Math.floor(Date.now() / 1000);

  // Check for an existing open entry
  const previousEntry = await getOpenEntry(db);

  // Close previous entry if one exists
  if (previousEntry) {
    await closeEntry(db, previousEntry.id, now);
  }

  // Create new entry
  const newEntry = await createEntry(db, {
    message,
    startedAt: now,
    timezone,
  });

  // Add tags if any
  if (tags.length > 0) {
    await addTags(db, newEntry.id, tags);
  }

  // Build confirmation message
  const timeStr = formatTime(now, timezone);
  const tagStr = tags.length > 0 ? ` ${tags.map((t) => `#${t}`).join(" ")}` : "";
  let responseText = `Clocked in at ${timeStr}: ${message}${tagStr}`;

  if (previousEntry) {
    const duration = now - previousEntry.started_at;
    const durationStr = formatDuration(duration);
    const prevTags = await getTagsForEntry(db, previousEntry.id);
    const prevTagStr =
      prevTags.length > 0 ? ` ${prevTags.map((t) => `#${t}`).join(" ")}` : "";
    responseText += `\nClosed previous entry: ${previousEntry.message}${prevTagStr} (${durationStr})`;
  }

  return {
    response_type: "in_channel",
    text: responseText,
  };
}
