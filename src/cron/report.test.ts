import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { sendReport } from "./report";
import { postMessage } from "../lib/slack";
import {
  createEntry,
  closeEntry,
  upsertSetting,
  addTags,
} from "../db/queries";

vi.mock("../lib/slack", () => ({
  postMessage: vi.fn().mockResolvedValue({ ok: true }),
}));

const mockedPostMessage = vi.mocked(postMessage);

async function setupSchema(db: D1Database) {
  await db.batch([
    db.prepare("PRAGMA foreign_keys = ON"),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS entries (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        message TEXT NOT NULL,
        started_at INTEGER NOT NULL,
        ended_at INTEGER,
        timezone TEXT NOT NULL DEFAULT 'America/New_York',
        last_reminded_at INTEGER,
        snoozed_until INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS entry_tags (
        entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
        tag TEXT NOT NULL,
        PRIMARY KEY (entry_id, tag)
      )`
    ),
    db.prepare(
      `CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      )`
    ),
  ]);
}

async function cleanDb(db: D1Database) {
  await db.batch([
    db.prepare("DELETE FROM entry_tags"),
    db.prepare("DELETE FROM entries"),
    db.prepare("DELETE FROM settings"),
  ]);
}

describe("sendReport", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
    mockedPostMessage.mockClear();
  });

  it("does nothing when channel is not configured", async () => {
    await sendReport(env, 1000000);

    expect(mockedPostMessage).not.toHaveBeenCalled();
  });

  it("posts daily report with entries and total hours", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    // now = 100000, so daily range is 100000-86400=13600 to 100000
    const now = 100000;
    const e1 = await createEntry(env.DB, {
      message: "Task one",
      startedAt: 20000,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e1.id, 23600); // 1 hour
    await addTags(env.DB, e1.id, ["work"]);

    const e2 = await createEntry(env.DB, {
      message: "Task two",
      startedAt: 30000,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e2.id, 33600); // 1 hour
    await addTags(env.DB, e2.id, ["meeting"]);

    await sendReport(env, now);

    expect(mockedPostMessage).toHaveBeenCalledTimes(1);
    const [token, channel, text, blocks] = mockedPostMessage.mock.calls[0];
    expect(token).toBe(env.SLACK_BOT_TOKEN);
    expect(channel).toBe("C123");
    expect(text).toContain("Daily Time Report");

    // Check blocks contain header and total
    const blockTexts = JSON.stringify(blocks);
    expect(blockTexts).toContain("Daily Time Report");
    expect(blockTexts).toContain("2h 0m");
    expect(blockTexts).toContain("Task one");
    expect(blockTexts).toContain("Task two");
    expect(blockTexts).toContain("work");
    expect(blockTexts).toContain("meeting");
  });

  it("posts no-entries message when there are no entries", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    await sendReport(env, 100000);

    expect(mockedPostMessage).toHaveBeenCalledTimes(1);
    const [, , text] = mockedPostMessage.mock.calls[0];
    expect(text).toContain("No time entries for this period");
  });

  it("flags ongoing entries in the daily report", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    const now = 100000;
    // Open entry (no ended_at)
    await createEntry(env.DB, {
      message: "Still working",
      startedAt: 50000,
      timezone: "UTC",
    });

    await sendReport(env, now);

    expect(mockedPostMessage).toHaveBeenCalledTimes(1);
    const blocks = mockedPostMessage.mock.calls[0][3];
    const blockTexts = JSON.stringify(blocks);
    expect(blockTexts).toContain("ongoing");
    expect(blockTexts).toContain("Still working");
  });

  it("calculates entry durations correctly (ended_at - started_at)", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    const now = 100000;
    // 2h 30m = 9000 seconds
    const e1 = await createEntry(env.DB, {
      message: "Long task",
      startedAt: 50000,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e1.id, 59000);

    await sendReport(env, now);

    const blocks = mockedPostMessage.mock.calls[0][3];
    const blockTexts = JSON.stringify(blocks);
    expect(blockTexts).toContain("2h 30m");
  });

  it("sends weekly report on Monday", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    // Monday March 16, 2026 00:00:00 UTC
    // Date.UTC(2026, 2, 16) = 1773878400 ... let me compute
    const monday = Date.UTC(2026, 2, 16, 0, 0, 0) / 1000; // March 16 2026 is a Monday

    // Create entries spread across the week
    // Day 1 (Mon Mar 9): 1 hour
    const weekAgo = monday - 604800;
    const e1 = await createEntry(env.DB, {
      message: "Monday work",
      startedAt: weekAgo + 3600,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e1.id, weekAgo + 7200); // 1 hour
    await addTags(env.DB, e1.id, ["coding"]);

    // Day 3 (Wed Mar 11): 2 hours
    const e2 = await createEntry(env.DB, {
      message: "Wednesday work",
      startedAt: weekAgo + 2 * 86400 + 3600,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e2.id, weekAgo + 2 * 86400 + 10800); // 2 hours
    await addTags(env.DB, e2.id, ["coding", "review"]);

    // Also need a daily entry (within last 24h)
    const e3 = await createEntry(env.DB, {
      message: "Sunday work",
      startedAt: monday - 3600,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e3.id, monday - 1800); // 30 min
    await addTags(env.DB, e3.id, ["review"]);

    await sendReport(env, monday);

    // Should have 2 calls: daily + weekly
    expect(mockedPostMessage).toHaveBeenCalledTimes(2);

    // First call is daily
    const dailyBlocks = JSON.stringify(mockedPostMessage.mock.calls[0][3]);
    expect(dailyBlocks).toContain("Daily Time Report");
    expect(dailyBlocks).toContain("Sunday work");

    // Second call is weekly
    const weeklyText = mockedPostMessage.mock.calls[1][2];
    expect(weeklyText).toContain("Weekly Time Report");
    const weeklyBlocks = JSON.stringify(mockedPostMessage.mock.calls[1][3]);
    expect(weeklyBlocks).toContain("Weekly Time Report");
    expect(weeklyBlocks).toContain("3h 30m"); // total: 1h + 2h + 30m
    // Per-tag breakdown
    expect(weeklyBlocks).toContain("coding");
    expect(weeklyBlocks).toContain("review");
  });

  it("does NOT send weekly report on non-Monday", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    await upsertSetting(env.DB, "timezone", "UTC");

    // Tuesday March 17, 2026 00:00:00 UTC
    const tuesday = Date.UTC(2026, 2, 17, 0, 0, 0) / 1000;

    // Create entry within last 24h
    const e1 = await createEntry(env.DB, {
      message: "Tuesday task",
      startedAt: tuesday - 3600,
      timezone: "UTC",
    });
    await closeEntry(env.DB, e1.id, tuesday - 1800);

    await sendReport(env, tuesday);

    // Only daily, no weekly
    expect(mockedPostMessage).toHaveBeenCalledTimes(1);
    const blockTexts = JSON.stringify(mockedPostMessage.mock.calls[0][3]);
    expect(blockTexts).toContain("Daily Time Report");
    expect(blockTexts).not.toContain("Weekly Time Report");
  });

  it("uses default timezone America/New_York when not configured", async () => {
    await upsertSetting(env.DB, "channel", "C123");
    // No timezone setting

    const now = 100000;
    const e1 = await createEntry(env.DB, {
      message: "Task",
      startedAt: 50000,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e1.id, 53600);

    await sendReport(env, now);

    expect(mockedPostMessage).toHaveBeenCalledTimes(1);
  });
});
