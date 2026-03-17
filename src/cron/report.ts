import type { Env } from "../index";
import { getEntriesByRange, getTagsForEntry, getSetting } from "../db/queries";
import type { Entry } from "../db/queries";
import { postMessage } from "../lib/slack";
import { formatTime, formatDate, formatDuration } from "../lib/time";

const DAY_SECONDS = 86400;
const WEEK_SECONDS = 604800;

interface EntryWithMeta {
  entry: Entry;
  tags: string[];
  duration: number;
  ongoing: boolean;
}

async function enrichEntries(
  db: D1Database,
  entries: Entry[],
  now: number
): Promise<EntryWithMeta[]> {
  const result: EntryWithMeta[] = [];
  for (const entry of entries) {
    const tags = await getTagsForEntry(db, entry.id);
    const ongoing = entry.ended_at === null;
    const end = ongoing ? now : entry.ended_at!;
    const duration = end - entry.started_at;
    result.push({ entry, tags, duration, ongoing });
  }
  return result;
}

function buildDailyBlocks(
  enriched: EntryWithMeta[],
  totalSeconds: number
): any[] {
  if (enriched.length === 0) {
    return [
      {
        type: "header",
        text: { type: "plain_text", text: "Daily Time Report" },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: "No time entries for this period.",
        },
      },
    ];
  }

  const blocks: any[] = [
    {
      type: "header",
      text: { type: "plain_text", text: "Daily Time Report" },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Total: ${formatDuration(totalSeconds)}*`,
      },
    },
    { type: "divider" },
  ];

  for (const { entry, tags, duration, ongoing } of enriched) {
    const tz = entry.timezone;
    const start = formatTime(entry.started_at, tz);
    const end = ongoing ? "ongoing" : formatTime(entry.ended_at!, tz);
    const date = formatDate(entry.started_at, tz);
    const tagStr = tags.length > 0 ? ` [${tags.join(", ")}]` : "";
    const ongoingFlag = ongoing ? " :rotating_light: *ongoing*" : "";
    const line = `*${date} ${start} - ${end}* (${formatDuration(duration)})${ongoingFlag}\n${entry.message}${tagStr}`;

    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: line },
    });
  }

  return blocks;
}

function buildWeeklyBlocks(
  enriched: EntryWithMeta[],
  totalSeconds: number,
  displayTimezone: string
): any[] {
  const blocks: any[] = [
    {
      type: "header",
      text: { type: "plain_text", text: "Weekly Time Report" },
    },
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Total: ${formatDuration(totalSeconds)}*`,
      },
    },
    { type: "divider" },
  ];

  // Breakdown by day
  const byDay = new Map<string, number>();
  for (const { entry, duration } of enriched) {
    const day = formatDate(entry.started_at, entry.timezone);
    byDay.set(day, (byDay.get(day) || 0) + duration);
  }

  let dayLines = "*Breakdown by day:*\n";
  for (const [day, seconds] of byDay) {
    dayLines += `  ${day}: ${formatDuration(seconds)}\n`;
  }
  blocks.push({
    type: "section",
    text: { type: "mrkdwn", text: dayLines.trimEnd() },
  });

  // Breakdown by tag
  const byTag = new Map<string, number>();
  for (const { tags, duration } of enriched) {
    for (const tag of tags) {
      byTag.set(tag, (byTag.get(tag) || 0) + duration);
    }
  }

  if (byTag.size > 0) {
    let tagLines = "*Breakdown by tag:*\n";
    for (const [tag, seconds] of byTag) {
      tagLines += `  ${tag}: ${formatDuration(seconds)}\n`;
    }
    blocks.push({
      type: "section",
      text: { type: "mrkdwn", text: tagLines.trimEnd() },
    });
  }

  return blocks;
}

export async function sendReport(env: Env, now?: number): Promise<void> {
  const currentTime = now ?? Math.floor(Date.now() / 1000);

  const channel = await getSetting(env.DB, "channel");
  if (!channel) return;

  const timezone =
    (await getSetting(env.DB, "timezone")) || "America/New_York";

  // Daily report
  const dailyEntries = await getEntriesByRange(
    env.DB,
    currentTime - DAY_SECONDS,
    currentTime
  );
  const dailyEnriched = await enrichEntries(env.DB, dailyEntries, currentTime);
  const dailyTotal = dailyEnriched.reduce((sum, e) => sum + e.duration, 0);
  const dailyBlocks = buildDailyBlocks(dailyEnriched, dailyTotal);

  const dailyText =
    dailyEnriched.length === 0
      ? "Daily Time Report — No time entries for this period"
      : `Daily Time Report — Total: ${formatDuration(dailyTotal)}`;

  await postMessage(env.SLACK_BOT_TOKEN, channel, dailyText, dailyBlocks);

  // Weekly report on Monday
  const utcDate = new Date(currentTime * 1000);
  if (utcDate.getUTCDay() === 1) {
    const weeklyEntries = await getEntriesByRange(
      env.DB,
      currentTime - WEEK_SECONDS,
      currentTime
    );
    const weeklyEnriched = await enrichEntries(
      env.DB,
      weeklyEntries,
      currentTime
    );
    const weeklyTotal = weeklyEnriched.reduce((sum, e) => sum + e.duration, 0);
    const weeklyBlocks = buildWeeklyBlocks(
      weeklyEnriched,
      weeklyTotal,
      timezone
    );
    const weeklyText = `Weekly Time Report — Total: ${formatDuration(weeklyTotal)}`;
    await postMessage(env.SLACK_BOT_TOKEN, channel, weeklyText, weeklyBlocks);
  }
}
