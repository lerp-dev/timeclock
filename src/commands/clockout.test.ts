import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { handleClockOut } from "./clockout";
import { createEntry } from "../db/queries";
import { formatTime, formatDuration } from "../lib/time";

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

describe("handleClockOut", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
    vi.restoreAllMocks();
  });

  it("returns error when no open entry exists", async () => {
    const result = await handleClockOut(env.DB, "", "test-token");

    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("not clocked in");
  });

  it("closes an open entry and returns confirmation with duration", async () => {
    const startedAt = Math.floor(Date.now() / 1000) - 3600; // 1 hour ago
    await createEntry(env.DB, {
      message: "Working on feature X",
      startedAt,
      timezone: "America/New_York",
    });

    const result = await handleClockOut(env.DB, "", "test-token");

    expect(result.response_type).toBe("in_channel");
    expect(result.text).toContain("Working on feature X");
    expect(result.text).toContain("1h 0m");

    // Verify the entry was actually closed
    const entry = await env.DB.prepare(
      "SELECT * FROM entries WHERE ended_at IS NOT NULL"
    ).first();
    expect(entry).not.toBeNull();
  });

  it("confirmation includes formatted start time, end time, and duration", async () => {
    const now = Math.floor(Date.now() / 1000);
    const startedAt = now - 5400; // 1.5 hours ago
    const timezone = "America/New_York";

    await createEntry(env.DB, {
      message: "Writing tests",
      startedAt,
      timezone,
    });

    // Set timezone in settings
    await env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('timezone', ?)"
    ).bind(timezone).run();

    const result = await handleClockOut(env.DB, "", "test-token");

    const expectedStartTime = formatTime(startedAt, timezone);
    const expectedDuration = formatDuration(5400);

    expect(result.text).toContain(expectedStartTime);
    expect(result.text).toContain(expectedDuration); // "1h 30m"
    expect(result.text).toContain("Writing tests");
  });
});
