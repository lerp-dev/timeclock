import { SlackResponse } from "../types";
import { getSetting, upsertSetting } from "../db/queries";

const VALID_KEYS = ["timezone", "channel", "reminder_hours"] as const;
type SettingKey = (typeof VALID_KEYS)[number];

const DEFAULTS: Record<SettingKey, string | null> = {
  timezone: "America/New_York",
  reminder_hours: "3",
  channel: null,
};

function isValidKey(key: string): key is SettingKey {
  return VALID_KEYS.includes(key as SettingKey);
}

function validateTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function validateReminderHours(value: string): boolean {
  const num = Number(value);
  return !isNaN(num) && num > 0;
}

async function getSettingWithDefault(
  db: D1Database,
  key: SettingKey
): Promise<string | null> {
  const value = await getSetting(db, key);
  return value ?? DEFAULTS[key];
}

export async function handleConfig(
  db: D1Database,
  text: string,
  token: string
): Promise<SlackResponse> {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const key = words[0];
  const value = words[1];

  // No arguments: list all settings
  if (!key) {
    const lines: string[] = [];
    for (const k of VALID_KEYS) {
      const current = await getSettingWithDefault(db, k);
      lines.push(`*${k}*: ${current ?? "_not set_"}`);
    }
    return {
      response_type: "ephemeral",
      text: lines.join("\n"),
    };
  }

  // Validate key
  if (!isValidKey(key)) {
    return {
      response_type: "ephemeral",
      text: `Unknown setting \`${key}\`. Valid keys: ${VALID_KEYS.join(", ")}`,
    };
  }

  // One argument: show current value
  if (!value) {
    const current = await getSettingWithDefault(db, key);
    return {
      response_type: "ephemeral",
      text: `*${key}*: ${current ?? "_not set_"}`,
    };
  }

  // Two arguments: validate and update
  if (key === "timezone") {
    if (!validateTimezone(value)) {
      return {
        response_type: "ephemeral",
        text: `\`${value}\` is an invalid timezone. Please use a valid IANA timezone (e.g. America/New_York).`,
      };
    }
  }

  if (key === "reminder_hours") {
    if (!validateReminderHours(value)) {
      return {
        response_type: "ephemeral",
        text: `\`${value}\` is not a positive number. reminder_hours must be a positive number.`,
      };
    }
  }

  await upsertSetting(db, key, value);

  return {
    response_type: "ephemeral",
    text: `Updated *${key}* to \`${value}\`.`,
  };
}
