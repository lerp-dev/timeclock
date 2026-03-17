import { SlackResponse } from "../types";
import {
  getEntriesByRange,
  getEntriesByTag,
  getTagsForEntry,
  getSetting,
  Entry,
} from "../db/queries";
import { parseTags } from "../lib/tags";
import {
  formatTime,
  formatDate,
  formatDuration,
  getDayRange,
  getWeekRange,
} from "../lib/time";

const DEFAULT_TIMEZONE = "America/New_York";

export async function handleTimesheet(
  db: D1Database,
  text: string,
  token: string
): Promise<SlackResponse> {
  const timezone =
    (await getSetting(db, "timezone")) ?? DEFAULT_TIMEZONE;

  const now = Math.floor(Date.now() / 1000);

  // Parse tag from text
  const { message: remaining, tags } = parseTags(text.trim());
  const filterTag = tags.length > 0 ? tags[0] : null;

  // Parse the date/range argument from remaining text
  const arg = remaining.trim().toLowerCase();

  let range: { start: number; end: number };
  let rangeLabel: string;

  if (!arg || arg === "today") {
    range = getDayRange(now, timezone);
    rangeLabel = formatDate(now, timezone);
  } else if (arg === "week") {
    range = getWeekRange(now, timezone);
    rangeLabel = `${formatDate(range.start, timezone)} - ${formatDate(range.end - 1, timezone)}`;
  } else {
    // Try to parse YYYY-MM-DD
    const match = arg.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) {
      return {
        response_type: "ephemeral",
        text: `Invalid argument: "${arg}". Use "today", "week", or "YYYY-MM-DD".`,
      };
    }
    const year = parseInt(match[1]);
    const month = parseInt(match[2]);
    const day = parseInt(match[3]);
    // Convert to epoch at noon UTC for that date, then get day range in timezone
    const approxEpoch = Math.floor(
      Date.UTC(year, month - 1, day, 12, 0, 0) / 1000
    );
    range = getDayRange(approxEpoch, timezone);
    rangeLabel = formatDate(range.start, timezone);
  }

  // Fetch entries
  const entries = filterTag
    ? await getEntriesByTag(db, filterTag, range.start, range.end)
    : await getEntriesByRange(db, range.start, range.end);

  if (entries.length === 0) {
    return {
      response_type: "ephemeral",
      text: "No entries found for this period.",
    };
  }

  // Build blocks
  const blocks: any[] = [];

  // Header
  const headerText = filterTag
    ? `Timesheet: ${rangeLabel} #${filterTag}`
    : `Timesheet: ${rangeLabel}`;

  blocks.push({
    type: "header",
    text: {
      type: "plain_text",
      text: headerText,
    },
  });

  // Entry blocks
  for (const entry of entries) {
    const entryTags = await getTagsForEntry(db, entry.id);
    const startTime = formatTime(entry.started_at, timezone);
    const endTime = entry.ended_at
      ? formatTime(entry.ended_at, timezone)
      : "ongoing";

    const duration = entry.ended_at
      ? formatDuration(entry.ended_at - entry.started_at)
      : "ongoing";

    const tagStr =
      entryTags.length > 0
        ? ` ${entryTags.map((t) => `#${t}`).join(" ")}`
        : "";

    const text = `*${startTime} - ${endTime}* (${duration})${tagStr}\n${entry.message}`;

    blocks.push({
      type: "section",
      text: {
        type: "mrkdwn",
        text,
      },
      accessory: {
        type: "overflow",
        action_id: "entry_overflow",
        options: [
          {
            text: { type: "plain_text", text: "Edit" },
            value: `edit:${entry.id}`,
          },
          {
            text: { type: "plain_text", text: "Delete" },
            value: `delete:${entry.id}`,
          },
        ],
      },
    });
  }

  return {
    response_type: "ephemeral",
    text: headerText,
    blocks,
  };
}
