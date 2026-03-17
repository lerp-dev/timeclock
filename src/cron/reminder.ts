import type { Env } from "../index";
import { getSetting, getStaleOpenEntries, updateReminder } from "../db/queries";
import { postMessage } from "../lib/slack";
import { formatDuration } from "../lib/time";

export async function checkReminders(env: Env): Promise<void> {
  const reminderHoursStr = (await getSetting(env.DB, "reminder_hours")) ?? "3";
  const reminderHours = parseFloat(reminderHoursStr);

  const channel = await getSetting(env.DB, "channel");
  if (!channel) {
    return;
  }

  const now = Math.floor(Date.now() / 1000);
  const olderThan = now - reminderHours * 3600;

  const staleEntries = await getStaleOpenEntries(env.DB, olderThan, now);

  for (const entry of staleEntries) {
    const durationSeconds = now - entry.started_at;
    const durationStr = formatDuration(durationSeconds);
    const text = `You've been clocked in for ${durationStr}: *${entry.message}*`;

    const blocks = [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text,
        },
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: { type: "plain_text", text: "Clock out now" },
            action_id: "clockout_now",
            value: String(entry.id),
            style: "primary",
          },
          {
            type: "button",
            text: { type: "plain_text", text: "Clock out at..." },
            action_id: "clockout_at",
            value: String(entry.id),
          },
          {
            type: "button",
            text: { type: "plain_text", text: "Still working" },
            action_id: "still_working",
            value: String(entry.id),
          },
        ],
      },
    ];

    await postMessage(env.SLACK_BOT_TOKEN, channel, text, blocks);
    await updateReminder(env.DB, entry.id, now);
  }
}
