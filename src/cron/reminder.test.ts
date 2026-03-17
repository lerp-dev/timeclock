import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { checkReminders } from "./reminder";
import { postMessage } from "../lib/slack";
import {
  createEntry,
  upsertSetting,
  getEntryById,
  updateReminder,
  snoozeEntry,
} from "../db/queries";

vi.mock("../lib/slack", () => ({
  postMessage: vi.fn().mockResolvedValue({ ok: true }),
  verifySlackRequest: vi.fn(),
  openModal: vi.fn(),
  updateMessage: vi.fn(),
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

describe("checkReminders", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
    mockedPostMessage.mockClear();
  });

  const testEnv = {
    get DB() {
      return env.DB;
    },
    SLACK_SIGNING_SECRET: "test-secret",
    SLACK_BOT_TOKEN: "xoxb-test-token",
  };

  it("sends reminder for entry older than reminder_hours with no prior reminder", async () => {
    await upsertSetting(env.DB, "channel", "C12345");
    await upsertSetting(env.DB, "reminder_hours", "3");

    const now = Math.floor(Date.now() / 1000);
    // Entry started 4 hours ago
    await createEntry(env.DB, {
      message: "Working on feature",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });

    await checkReminders(testEnv);

    expect(mockedPostMessage).toHaveBeenCalledOnce();
    expect(mockedPostMessage).toHaveBeenCalledWith(
      "xoxb-test-token",
      "C12345",
      expect.stringContaining("Working on feature"),
      expect.any(Array)
    );
  });

  it("does not send if no channel is configured", async () => {
    // No channel setting
    await upsertSetting(env.DB, "reminder_hours", "3");

    const now = Math.floor(Date.now() / 1000);
    await createEntry(env.DB, {
      message: "Working on feature",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });

    await checkReminders(testEnv);

    expect(mockedPostMessage).not.toHaveBeenCalled();
  });

  it("does not send if snoozed_until is in the future", async () => {
    await upsertSetting(env.DB, "channel", "C12345");

    const now = Math.floor(Date.now() / 1000);
    const entry = await createEntry(env.DB, {
      message: "Snoozed task",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });
    // Snoozed until 1 hour from now
    await snoozeEntry(env.DB, entry.id, now + 3600);

    await checkReminders(testEnv);

    expect(mockedPostMessage).not.toHaveBeenCalled();
  });

  it("does not send if last_reminded_at is less than reminder_hours ago", async () => {
    await upsertSetting(env.DB, "channel", "C12345");
    await upsertSetting(env.DB, "reminder_hours", "3");

    const now = Math.floor(Date.now() / 1000);
    const entry = await createEntry(env.DB, {
      message: "Recently reminded",
      startedAt: now - 5 * 3600,
      timezone: "America/New_York",
    });
    // Reminded 1 hour ago (within the 3-hour window)
    await updateReminder(env.DB, entry.id, now - 1 * 3600);

    await checkReminders(testEnv);

    expect(mockedPostMessage).not.toHaveBeenCalled();
  });

  it("sends again if last_reminded_at is more than reminder_hours ago", async () => {
    await upsertSetting(env.DB, "channel", "C12345");
    await upsertSetting(env.DB, "reminder_hours", "3");

    const now = Math.floor(Date.now() / 1000);
    const entry = await createEntry(env.DB, {
      message: "Old reminder",
      startedAt: now - 10 * 3600,
      timezone: "America/New_York",
    });
    // Reminded 4 hours ago (outside the 3-hour window)
    await updateReminder(env.DB, entry.id, now - 4 * 3600);

    await checkReminders(testEnv);

    expect(mockedPostMessage).toHaveBeenCalledOnce();
  });

  it("updates last_reminded_at after sending", async () => {
    await upsertSetting(env.DB, "channel", "C12345");

    const now = Math.floor(Date.now() / 1000);
    const entry = await createEntry(env.DB, {
      message: "Track reminder time",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });

    await checkReminders(testEnv);

    const updated = await getEntryById(env.DB, entry.id);
    expect(updated!.last_reminded_at).not.toBeNull();
    // last_reminded_at should be close to now (within 5 seconds)
    expect(updated!.last_reminded_at).toBeGreaterThan(now - 5);
    expect(updated!.last_reminded_at).toBeLessThanOrEqual(now + 5);
  });

  it("reminder message includes correct buttons with entry ID", async () => {
    await upsertSetting(env.DB, "channel", "C12345");

    const now = Math.floor(Date.now() / 1000);
    const entry = await createEntry(env.DB, {
      message: "Button test",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });

    await checkReminders(testEnv);

    expect(mockedPostMessage).toHaveBeenCalledOnce();
    const blocks = mockedPostMessage.mock.calls[0][3];
    expect(blocks).toBeDefined();

    // Find the actions block
    const actionsBlock = blocks!.find((b: any) => b.type === "actions");
    expect(actionsBlock).toBeDefined();

    const elements = actionsBlock.elements;
    expect(elements).toHaveLength(3);

    // Check button action_ids and values
    const clockoutNow = elements.find(
      (e: any) => e.action_id === "clockout_now"
    );
    expect(clockoutNow).toBeDefined();
    expect(clockoutNow.value).toBe(String(entry.id));

    const clockoutAt = elements.find(
      (e: any) => e.action_id === "clockout_at"
    );
    expect(clockoutAt).toBeDefined();
    expect(clockoutAt.value).toBe(String(entry.id));

    const stillWorking = elements.find(
      (e: any) => e.action_id === "still_working"
    );
    expect(stillWorking).toBeDefined();
    expect(stillWorking.value).toBe(String(entry.id));
  });

  it("does nothing when no open entries exist", async () => {
    await upsertSetting(env.DB, "channel", "C12345");

    await checkReminders(testEnv);

    expect(mockedPostMessage).not.toHaveBeenCalled();
  });

  it("uses default of 3 hours when reminder_hours is not set", async () => {
    await upsertSetting(env.DB, "channel", "C12345");
    // No reminder_hours setting

    const now = Math.floor(Date.now() / 1000);
    // Entry started 4 hours ago (> default 3)
    await createEntry(env.DB, {
      message: "Default hours test",
      startedAt: now - 4 * 3600,
      timezone: "America/New_York",
    });

    await checkReminders(testEnv);

    expect(mockedPostMessage).toHaveBeenCalledOnce();
  });
});
