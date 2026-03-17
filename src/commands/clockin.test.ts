import { describe, it, expect, beforeEach, vi, afterEach } from "vitest";
import { env } from "cloudflare:test";
import { handleClockIn } from "./clockin";
import {
  getOpenEntry,
  getTagsForEntry,
  getEntryById,
  upsertSetting,
} from "../db/queries";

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

describe("handleClockIn", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-17T14:30:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates an entry with a simple message", async () => {
    const result = await handleClockIn(env.DB, "working on API docs", "token");

    expect(result.response_type).toBe("in_channel");

    const open = await getOpenEntry(env.DB);
    expect(open).not.toBeNull();
    expect(open!.message).toBe("working on API docs");
    expect(open!.ended_at).toBeNull();
  });

  it("creates an entry with tags and stores them", async () => {
    const result = await handleClockIn(
      env.DB,
      "working on API docs #backend #api",
      "token"
    );

    expect(result.response_type).toBe("in_channel");

    const open = await getOpenEntry(env.DB);
    expect(open).not.toBeNull();
    expect(open!.message).toBe("working on API docs");

    const tags = await getTagsForEntry(env.DB, open!.id);
    expect(tags).toEqual(["api", "backend"]);
  });

  it("returns error when no message is provided", async () => {
    const result = await handleClockIn(env.DB, "", "token");

    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain(
      "Please provide a message: `/clockin working on API docs`"
    );

    const open = await getOpenEntry(env.DB);
    expect(open).toBeNull();
  });

  it("closes previous entry and creates new one when already clocked in", async () => {
    // Clock in first time
    await handleClockIn(env.DB, "first task", "token");
    const firstEntry = await getOpenEntry(env.DB);
    expect(firstEntry).not.toBeNull();
    const firstId = firstEntry!.id;

    // Advance time
    vi.setSystemTime(new Date("2026-03-17T15:30:00Z"));

    // Clock in again
    const result = await handleClockIn(env.DB, "second task", "token");

    expect(result.response_type).toBe("in_channel");
    // Should mention the previous entry was closed
    expect(result.text).toContain("first task");

    // Previous entry should be closed
    const closedEntry = await getEntryById(env.DB, firstId);
    expect(closedEntry).not.toBeNull();
    expect(closedEntry!.ended_at).not.toBeNull();

    // New entry should be open
    const openEntry = await getOpenEntry(env.DB);
    expect(openEntry).not.toBeNull();
    expect(openEntry!.message).toBe("second task");
    expect(openEntry!.id).not.toBe(firstId);
  });

  it("uses timezone from settings", async () => {
    await upsertSetting(env.DB, "timezone", "America/Chicago");

    await handleClockIn(env.DB, "timezone test", "token");

    const open = await getOpenEntry(env.DB);
    expect(open).not.toBeNull();
    expect(open!.timezone).toBe("America/Chicago");
  });

  it("defaults to America/New_York when no timezone setting exists", async () => {
    await handleClockIn(env.DB, "default tz test", "token");

    const open = await getOpenEntry(env.DB);
    expect(open).not.toBeNull();
    expect(open!.timezone).toBe("America/New_York");
  });

  it("confirmation message includes entry details", async () => {
    const result = await handleClockIn(
      env.DB,
      "writing tests #dev #tdd",
      "token"
    );

    expect(result.response_type).toBe("in_channel");
    expect(result.text).toContain("writing tests");
    expect(result.text).toMatch(/#dev/);
    expect(result.text).toMatch(/#tdd/);
  });
});
