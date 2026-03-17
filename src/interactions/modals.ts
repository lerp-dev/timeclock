import { Entry } from "../db/queries";

/**
 * Convert epoch seconds to "YYYY-MM-DD" in the given timezone.
 */
export function epochToDateString(
  epochSeconds: number,
  timezone: string
): string {
  const date = new Date(epochSeconds * 1000);
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
  return parts; // en-CA gives YYYY-MM-DD
}

/**
 * Convert epoch seconds to "HH:MM" (24h) in the given timezone.
 */
export function epochToTimeString(
  epochSeconds: number,
  timezone: string
): string {
  const date = new Date(epochSeconds * 1000);
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return parts; // en-GB gives HH:MM in 24h
}

/**
 * Convert "YYYY-MM-DD" and "HH:MM" in a timezone to epoch seconds.
 */
export function dateTimeToEpoch(
  dateStr: string,
  timeStr: string,
  timezone: string
): number {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hour, minute] = timeStr.split(":").map(Number);

  // Use the same approach as time.ts: create a noon UTC date, find offset
  const approx = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  const localParts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(approx);

  const localHour = parseInt(
    localParts.find((p) => p.type === "hour")!.value
  );
  const localMinute = parseInt(
    localParts.find((p) => p.type === "minute")!.value
  );

  // offset = localTime - utcTime (in minutes), where UTC is noon
  const offsetMinutes = (localHour - 12) * 60 + localMinute;

  // Target time in UTC = target local time - offset
  const targetUtcMs =
    Date.UTC(year, month - 1, day, hour, minute, 0) -
    offsetMinutes * 60 * 1000;
  return targetUtcMs / 1000;
}

/**
 * Build the edit entry modal view.
 */
export function buildEditEntryModal(
  entry: Entry,
  tags: string[]
): any {
  const tz = entry.timezone;
  const startDate = epochToDateString(entry.started_at, tz);
  const startTime = epochToTimeString(entry.started_at, tz);

  const endDate = entry.ended_at
    ? epochToDateString(entry.ended_at, tz)
    : undefined;
  const endTime = entry.ended_at
    ? epochToTimeString(entry.ended_at, tz)
    : undefined;

  const tagsStr = tags.map((t) => `#${t}`).join(" ");

  const blocks: any[] = [
    {
      type: "input",
      block_id: "start_date",
      element: {
        type: "datepicker",
        action_id: "start_date_value",
        initial_date: startDate,
      },
      label: { type: "plain_text", text: "Start Date" },
    },
    {
      type: "input",
      block_id: "start_time",
      element: {
        type: "timepicker",
        action_id: "start_time_value",
        initial_time: startTime,
      },
      label: { type: "plain_text", text: "Start Time" },
    },
    {
      type: "input",
      block_id: "end_date",
      optional: true,
      element: {
        type: "datepicker",
        action_id: "end_date_value",
        ...(endDate ? { initial_date: endDate } : {}),
      },
      label: { type: "plain_text", text: "End Date" },
    },
    {
      type: "input",
      block_id: "end_time",
      optional: true,
      element: {
        type: "timepicker",
        action_id: "end_time_value",
        ...(endTime ? { initial_time: endTime } : {}),
      },
      label: { type: "plain_text", text: "End Time" },
    },
    {
      type: "input",
      block_id: "message",
      element: {
        type: "plain_text_input",
        action_id: "message_value",
        initial_value: entry.message,
      },
      label: { type: "plain_text", text: "Message" },
    },
    {
      type: "input",
      block_id: "timezone",
      element: {
        type: "plain_text_input",
        action_id: "timezone_value",
        initial_value: entry.timezone,
      },
      label: { type: "plain_text", text: "Timezone" },
    },
    {
      type: "input",
      block_id: "tags",
      optional: true,
      element: {
        type: "plain_text_input",
        action_id: "tags_value",
        initial_value: tagsStr,
      },
      label: { type: "plain_text", text: "Tags" },
    },
  ];

  return {
    type: "modal",
    callback_id: "edit_entry_modal",
    private_metadata: JSON.stringify({ entry_id: entry.id }),
    title: { type: "plain_text", text: "Edit Entry" },
    submit: { type: "plain_text", text: "Save" },
    close: { type: "plain_text", text: "Cancel" },
    blocks,
  };
}

/**
 * Build the clockout-at modal view.
 */
export function buildClockoutAtModal(entry: Entry): any {
  return {
    type: "modal",
    callback_id: "clockout_at_modal",
    private_metadata: JSON.stringify({ entry_id: entry.id }),
    title: { type: "plain_text", text: "Clock Out At" },
    submit: { type: "plain_text", text: "Clock Out" },
    close: { type: "plain_text", text: "Cancel" },
    blocks: [
      {
        type: "input",
        block_id: "end_date",
        element: {
          type: "datepicker",
          action_id: "end_date_value",
        },
        label: { type: "plain_text", text: "End Date" },
      },
      {
        type: "input",
        block_id: "end_time",
        element: {
          type: "timepicker",
          action_id: "end_time_value",
        },
        label: { type: "plain_text", text: "End Time" },
      },
    ],
  };
}
