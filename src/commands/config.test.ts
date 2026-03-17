import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import { handleConfig } from "./config";
import { upsertSetting } from "../db/queries";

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

describe("handleConfig", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
  });

  it("lists all settings with defaults when no args provided", async () => {
    const result = await handleConfig(env.DB, "", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("timezone");
    expect(result.text).toContain("America/New_York");
    expect(result.text).toContain("channel");
    expect(result.text).toContain("not set");
    expect(result.text).toContain("reminder_hours");
    expect(result.text).toContain("3");
  });

  it("shows current timezone value when single arg 'timezone'", async () => {
    const result = await handleConfig(env.DB, "timezone", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("timezone");
    expect(result.text).toContain("America/New_York");
  });

  it("sets timezone to a valid value", async () => {
    const result = await handleConfig(env.DB, "timezone America/Chicago", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("timezone");
    expect(result.text).toContain("America/Chicago");

    // Verify it persisted
    const check = await handleConfig(env.DB, "timezone", "token");
    expect(check.text).toContain("America/Chicago");
  });

  it("returns error for invalid timezone", async () => {
    const result = await handleConfig(env.DB, "timezone Fake/Nowhere", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("invalid timezone");
  });

  it("sets channel and confirms", async () => {
    const result = await handleConfig(env.DB, "channel C12345678", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("channel");
    expect(result.text).toContain("C12345678");

    const check = await handleConfig(env.DB, "channel", "token");
    expect(check.text).toContain("C12345678");
  });

  it("sets reminder_hours to a valid number", async () => {
    const result = await handleConfig(env.DB, "reminder_hours 5", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("reminder_hours");
    expect(result.text).toContain("5");

    const check = await handleConfig(env.DB, "reminder_hours", "token");
    expect(check.text).toContain("5");
  });

  it("returns error for non-number reminder_hours", async () => {
    const result = await handleConfig(env.DB, "reminder_hours abc", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("positive number");
  });

  it("returns error for unknown key with list of valid keys", async () => {
    const result = await handleConfig(env.DB, "badkey somevalue", "token");
    expect(result.response_type).toBe("ephemeral");
    expect(result.text).toContain("Unknown setting");
    expect(result.text).toContain("timezone");
    expect(result.text).toContain("channel");
    expect(result.text).toContain("reminder_hours");
  });
});
