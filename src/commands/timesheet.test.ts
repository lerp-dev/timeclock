import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { handleTimesheet } from "./timesheet";
import { createEntry, closeEntry, addTags, upsertSetting } from "../db/queries";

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

// 2026-03-17 12:00:00 EDT (America/New_York) = UTC 16:00:00
// EDT offset is UTC-4
// Midnight EDT on 2026-03-17 = 2026-03-17 04:00:00 UTC = 1773979200
// Midnight EDT on 2026-03-18 = 2026-03-18 04:00:00 UTC = 1774065600
// For "week" (Mon-Sun): 2026-03-16 is Monday, 2026-03-17 is Tuesday
// Midnight EDT on 2026-03-16 = 2026-03-16 04:00:00 UTC = 1773892800
// Midnight EDT on 2026-03-23 = 2026-03-23 04:00:00 UTC = 1774497600

// We'll use a fixed "now" timestamp: 2026-03-17 12:00:00 EDT = 1773979200 + 12*3600 = wait, let me compute properly
// 2026-03-17 00:00:00 UTC = Date.UTC(2026, 2, 17) / 1000
// EDT = UTC-4, so midnight EDT = 04:00 UTC
// 2026-03-17 04:00:00 UTC in epoch seconds:
const MAR_17_MIDNIGHT_EDT = Math.floor(
  Date.UTC(2026, 2, 17, 4, 0, 0) / 1000
);
const MAR_17_NOON_EDT = MAR_17_MIDNIGHT_EDT + 12 * 3600;
const MAR_18_MIDNIGHT_EDT = Math.floor(
  Date.UTC(2026, 2, 18, 4, 0, 0) / 1000
);

// For a specific date test: 2026-03-15 (Sunday)
// EDT: midnight = 2026-03-15 04:00:00 UTC
const MAR_15_MIDNIGHT_EDT = Math.floor(
  Date.UTC(2026, 2, 15, 4, 0, 0) / 1000
);
const MAR_15_NOON_EDT = MAR_15_MIDNIGHT_EDT + 12 * 3600;

describe("handleTimesheet", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
    await upsertSetting(env.DB, "timezone", "America/New_York");
  });

  it("default (no args) shows today's entries", async () => {
    // Freeze time to Mar 17 noon EDT
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    // Entry within today
    const e = await createEntry(env.DB, {
      message: "Morning work",
      startedAt: MAR_17_MIDNIGHT_EDT + 3600, // 1am EDT
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e.id, MAR_17_MIDNIGHT_EDT + 7200); // 2am EDT

    // Entry outside today (yesterday)
    const e2 = await createEntry(env.DB, {
      message: "Yesterday work",
      startedAt: MAR_17_MIDNIGHT_EDT - 7200,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e2.id, MAR_17_MIDNIGHT_EDT - 3600);

    const result = await handleTimesheet(env.DB, "", "test-token");

    expect(result.blocks).toBeDefined();
    expect(result.text).toContain("Timesheet");
    // Should contain today's entry
    const blockTexts = JSON.stringify(result.blocks);
    expect(blockTexts).toContain("Morning work");
    expect(blockTexts).not.toContain("Yesterday work");

    vi.useRealTimers();
  });

  it('"week" arg shows current week\'s entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    // 2026-03-17 is Tuesday. Week starts Monday 2026-03-16.
    // Entry on Monday (Mar 16)
    const monday9am = MAR_17_MIDNIGHT_EDT - 15 * 3600; // 15 hours before midnight Tue = Mon 9am
    const e1 = await createEntry(env.DB, {
      message: "Monday task",
      startedAt: monday9am,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e1.id, monday9am + 3600);

    // Entry on Tuesday (Mar 17)
    const e2 = await createEntry(env.DB, {
      message: "Tuesday task",
      startedAt: MAR_17_MIDNIGHT_EDT + 3600,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e2.id, MAR_17_MIDNIGHT_EDT + 7200);

    // Entry before the week (Mar 14, Saturday of previous week)
    const e3 = await createEntry(env.DB, {
      message: "Last week task",
      startedAt: MAR_17_MIDNIGHT_EDT - 3 * 86400,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e3.id, MAR_17_MIDNIGHT_EDT - 3 * 86400 + 3600);

    const result = await handleTimesheet(env.DB, "week", "test-token");

    const blockTexts = JSON.stringify(result.blocks);
    expect(blockTexts).toContain("Monday task");
    expect(blockTexts).toContain("Tuesday task");
    expect(blockTexts).not.toContain("Last week task");

    vi.useRealTimers();
  });

  it('specific date "2026-03-15" shows that day\'s entries', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    // Entry on Mar 15
    const e1 = await createEntry(env.DB, {
      message: "March 15 task",
      startedAt: MAR_15_NOON_EDT,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e1.id, MAR_15_NOON_EDT + 3600);

    // Entry on Mar 17
    const e2 = await createEntry(env.DB, {
      message: "March 17 task",
      startedAt: MAR_17_NOON_EDT,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e2.id, MAR_17_NOON_EDT + 3600);

    const result = await handleTimesheet(env.DB, "2026-03-15", "test-token");

    const blockTexts = JSON.stringify(result.blocks);
    expect(blockTexts).toContain("March 15 task");
    expect(blockTexts).not.toContain("March 17 task");

    vi.useRealTimers();
  });

  it("tag filter #api shows only tagged entries", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    const e1 = await createEntry(env.DB, {
      message: "API work",
      startedAt: MAR_17_MIDNIGHT_EDT + 3600,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e1.id, MAR_17_MIDNIGHT_EDT + 7200);
    await addTags(env.DB, e1.id, ["api"]);

    const e2 = await createEntry(env.DB, {
      message: "Frontend work",
      startedAt: MAR_17_MIDNIGHT_EDT + 7200,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e2.id, MAR_17_MIDNIGHT_EDT + 10800);
    await addTags(env.DB, e2.id, ["frontend"]);

    const result = await handleTimesheet(env.DB, "#api", "test-token");

    const blockTexts = JSON.stringify(result.blocks);
    expect(blockTexts).toContain("API work");
    expect(blockTexts).not.toContain("Frontend work");

    vi.useRealTimers();
  });

  it("empty result returns friendly message", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    const result = await handleTimesheet(env.DB, "", "test-token");

    expect(result.text).toBe("No entries found for this period.");
    expect(result.blocks).toBeUndefined();

    vi.useRealTimers();
  });

  it("entry blocks include overflow menu with Edit and Delete options", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    const e = await createEntry(env.DB, {
      message: "Button test",
      startedAt: MAR_17_MIDNIGHT_EDT + 3600,
      timezone: "America/New_York",
    });
    await closeEntry(env.DB, e.id, MAR_17_MIDNIGHT_EDT + 7200);

    const result = await handleTimesheet(env.DB, "", "test-token");

    expect(result.blocks).toBeDefined();
    const blocks = result.blocks!;

    // Find section block with overflow accessory
    const sectionBlock = blocks.find(
      (b: any) =>
        b.type === "section" &&
        b.accessory?.action_id === "entry_overflow"
    );
    expect(sectionBlock).toBeDefined();

    const options = sectionBlock.accessory.options;
    expect(options).toHaveLength(2);
    expect(options[0].value).toBe(`edit:${e.id}`);
    expect(options[1].value).toBe(`delete:${e.id}`);

    vi.useRealTimers();
  });

  it('open entries show "ongoing" instead of end time', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(MAR_17_NOON_EDT * 1000));

    await createEntry(env.DB, {
      message: "Still working",
      startedAt: MAR_17_MIDNIGHT_EDT + 3600,
      timezone: "America/New_York",
    });

    const result = await handleTimesheet(env.DB, "", "test-token");

    const blockTexts = JSON.stringify(result.blocks);
    expect(blockTexts).toContain("ongoing");
    expect(blockTexts).toContain("Still working");

    vi.useRealTimers();
  });
});
