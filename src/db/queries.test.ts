import { describe, it, expect, beforeEach } from "vitest";
import { env } from "cloudflare:test";
import {
  createEntry,
  closeEntry,
  getOpenEntry,
  getEntriesByRange,
  getEntryById,
  updateEntry,
  deleteEntry,
  upsertSetting,
  getSetting,
  addTags,
  getTagsForEntry,
  getEntriesByTag,
  updateReminder,
  snoozeEntry,
  getStaleOpenEntries,
} from "./queries";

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

describe("database queries", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
    await cleanDb(env.DB);
  });

  describe("createEntry", () => {
    it("creates an entry and returns it with all fields", async () => {
      const entry = await createEntry(env.DB, {
        message: "Working on timeclock",
        startedAt: 1000,
        timezone: "America/New_York",
      });

      expect(entry.id).toBe(1);
      expect(entry.message).toBe("Working on timeclock");
      expect(entry.started_at).toBe(1000);
      expect(entry.ended_at).toBeNull();
      expect(entry.timezone).toBe("America/New_York");
      expect(entry.last_reminded_at).toBeNull();
      expect(entry.snoozed_until).toBeNull();
      expect(entry.created_at).toBeTypeOf("number");
      expect(entry.updated_at).toBeTypeOf("number");
    });

    it("auto-increments ids", async () => {
      const e1 = await createEntry(env.DB, {
        message: "First",
        startedAt: 1000,
        timezone: "UTC",
      });
      const e2 = await createEntry(env.DB, {
        message: "Second",
        startedAt: 2000,
        timezone: "UTC",
      });
      expect(e2.id).toBeGreaterThan(e1.id);
    });
  });

  describe("closeEntry", () => {
    it("sets ended_at on an open entry", async () => {
      const entry = await createEntry(env.DB, {
        message: "Task",
        startedAt: 1000,
        timezone: "UTC",
      });

      await closeEntry(env.DB, entry.id, 2000);

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated).not.toBeNull();
      expect(updated!.ended_at).toBe(2000);
      expect(updated!.updated_at).toBeGreaterThanOrEqual(entry.updated_at);
    });
  });

  describe("getOpenEntry", () => {
    it("returns null when no open entries exist", async () => {
      const result = await getOpenEntry(env.DB);
      expect(result).toBeNull();
    });

    it("returns the open entry", async () => {
      await createEntry(env.DB, {
        message: "Open task",
        startedAt: 1000,
        timezone: "UTC",
      });

      const open = await getOpenEntry(env.DB);
      expect(open).not.toBeNull();
      expect(open!.message).toBe("Open task");
    });

    it("does not return closed entries", async () => {
      const entry = await createEntry(env.DB, {
        message: "Closed task",
        startedAt: 1000,
        timezone: "UTC",
      });
      await closeEntry(env.DB, entry.id, 2000);

      const open = await getOpenEntry(env.DB);
      expect(open).toBeNull();
    });
  });

  describe("getEntriesByRange", () => {
    it("returns entries overlapping the range", async () => {
      // Entry fully within range
      const e1 = await createEntry(env.DB, {
        message: "Within",
        startedAt: 100,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e1.id, 200);

      // Entry starting before range, ending within
      const e2 = await createEntry(env.DB, {
        message: "Overlap start",
        startedAt: 50,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e2.id, 150);

      // Entry starting within range, ending after
      const e3 = await createEntry(env.DB, {
        message: "Overlap end",
        startedAt: 250,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e3.id, 350);

      // Entry completely outside range
      const e4 = await createEntry(env.DB, {
        message: "Outside",
        startedAt: 400,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e4.id, 500);

      // Open entry started within range
      await createEntry(env.DB, {
        message: "Open within",
        startedAt: 150,
        timezone: "UTC",
      });

      const results = await getEntriesByRange(env.DB, 100, 300);
      const messages = results.map((e) => e.message);
      expect(messages).toContain("Within");
      expect(messages).toContain("Overlap start");
      expect(messages).toContain("Overlap end");
      expect(messages).toContain("Open within");
      expect(messages).not.toContain("Outside");
    });

    it("returns empty array when no entries match", async () => {
      const results = await getEntriesByRange(env.DB, 100, 200);
      expect(results).toEqual([]);
    });
  });

  describe("getEntryById", () => {
    it("returns the entry by id", async () => {
      const entry = await createEntry(env.DB, {
        message: "Find me",
        startedAt: 1000,
        timezone: "UTC",
      });

      const found = await getEntryById(env.DB, entry.id);
      expect(found).not.toBeNull();
      expect(found!.message).toBe("Find me");
    });

    it("returns null for non-existent id", async () => {
      const found = await getEntryById(env.DB, 999);
      expect(found).toBeNull();
    });
  });

  describe("updateEntry", () => {
    it("updates message", async () => {
      const entry = await createEntry(env.DB, {
        message: "Original",
        startedAt: 1000,
        timezone: "UTC",
      });

      await updateEntry(env.DB, entry.id, { message: "Updated" });

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.message).toBe("Updated");
    });

    it("updates multiple fields at once", async () => {
      const entry = await createEntry(env.DB, {
        message: "Original",
        startedAt: 1000,
        timezone: "UTC",
      });

      await updateEntry(env.DB, entry.id, {
        message: "New message",
        started_at: 2000,
        timezone: "America/Chicago",
      });

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.message).toBe("New message");
      expect(updated!.started_at).toBe(2000);
      expect(updated!.timezone).toBe("America/Chicago");
    });

    it("does nothing when no updates provided", async () => {
      const entry = await createEntry(env.DB, {
        message: "Unchanged",
        startedAt: 1000,
        timezone: "UTC",
      });

      await updateEntry(env.DB, entry.id, {});

      const same = await getEntryById(env.DB, entry.id);
      expect(same!.message).toBe("Unchanged");
      expect(same!.updated_at).toBe(entry.updated_at);
    });

    it("updates ended_at", async () => {
      const entry = await createEntry(env.DB, {
        message: "Task",
        startedAt: 1000,
        timezone: "UTC",
      });

      await updateEntry(env.DB, entry.id, { ended_at: 5000 });

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.ended_at).toBe(5000);
    });
  });

  describe("deleteEntry", () => {
    it("deletes an entry", async () => {
      const entry = await createEntry(env.DB, {
        message: "Delete me",
        startedAt: 1000,
        timezone: "UTC",
      });

      await deleteEntry(env.DB, entry.id);

      const found = await getEntryById(env.DB, entry.id);
      expect(found).toBeNull();
    });

    it("cascades to delete tags", async () => {
      const entry = await createEntry(env.DB, {
        message: "Tagged",
        startedAt: 1000,
        timezone: "UTC",
      });
      await addTags(env.DB, entry.id, ["work", "project"]);

      await deleteEntry(env.DB, entry.id);

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toEqual([]);
    });
  });

  describe("upsertSetting / getSetting", () => {
    it("inserts a new setting", async () => {
      await upsertSetting(env.DB, "theme", "dark");
      const value = await getSetting(env.DB, "theme");
      expect(value).toBe("dark");
    });

    it("updates an existing setting", async () => {
      await upsertSetting(env.DB, "theme", "dark");
      await upsertSetting(env.DB, "theme", "light");
      const value = await getSetting(env.DB, "theme");
      expect(value).toBe("light");
    });

    it("returns null for non-existent setting", async () => {
      const value = await getSetting(env.DB, "nonexistent");
      expect(value).toBeNull();
    });
  });

  describe("addTags / getTagsForEntry", () => {
    it("adds tags to an entry", async () => {
      const entry = await createEntry(env.DB, {
        message: "Tagged entry",
        startedAt: 1000,
        timezone: "UTC",
      });

      await addTags(env.DB, entry.id, ["work", "meeting", "admin"]);

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toEqual(["admin", "meeting", "work"]);
    });

    it("handles duplicate tags gracefully", async () => {
      const entry = await createEntry(env.DB, {
        message: "Dupes",
        startedAt: 1000,
        timezone: "UTC",
      });

      await addTags(env.DB, entry.id, ["work", "work", "meeting"]);

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toEqual(["meeting", "work"]);
    });

    it("handles empty tags array", async () => {
      const entry = await createEntry(env.DB, {
        message: "No tags",
        startedAt: 1000,
        timezone: "UTC",
      });

      await addTags(env.DB, entry.id, []);

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toEqual([]);
    });

    it("returns empty array for entry with no tags", async () => {
      const entry = await createEntry(env.DB, {
        message: "Untagged",
        startedAt: 1000,
        timezone: "UTC",
      });

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toEqual([]);
    });
  });

  describe("getEntriesByTag", () => {
    it("returns entries with a specific tag in range", async () => {
      const e1 = await createEntry(env.DB, {
        message: "Work task",
        startedAt: 100,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e1.id, 200);
      await addTags(env.DB, e1.id, ["work"]);

      const e2 = await createEntry(env.DB, {
        message: "Personal task",
        startedAt: 100,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e2.id, 200);
      await addTags(env.DB, e2.id, ["personal"]);

      const e3 = await createEntry(env.DB, {
        message: "Work outside range",
        startedAt: 500,
        timezone: "UTC",
      });
      await closeEntry(env.DB, e3.id, 600);
      await addTags(env.DB, e3.id, ["work"]);

      const results = await getEntriesByTag(env.DB, "work", 50, 300);
      expect(results).toHaveLength(1);
      expect(results[0].message).toBe("Work task");
    });

    it("returns empty when no entries match tag", async () => {
      const results = await getEntriesByTag(env.DB, "nonexistent", 0, 99999);
      expect(results).toEqual([]);
    });
  });

  describe("updateReminder", () => {
    it("sets last_reminded_at", async () => {
      const entry = await createEntry(env.DB, {
        message: "Remind me",
        startedAt: 1000,
        timezone: "UTC",
      });

      await updateReminder(env.DB, entry.id, 5000);

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.last_reminded_at).toBe(5000);
    });
  });

  describe("snoozeEntry", () => {
    it("sets snoozed_until", async () => {
      const entry = await createEntry(env.DB, {
        message: "Snooze me",
        startedAt: 1000,
        timezone: "UTC",
      });

      await snoozeEntry(env.DB, entry.id, 9000);

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.snoozed_until).toBe(9000);
    });
  });

  describe("getStaleOpenEntries", () => {
    it("returns open entries older than threshold", async () => {
      // Old open entry - should be returned
      await createEntry(env.DB, {
        message: "Stale",
        startedAt: 100,
        timezone: "UTC",
      });

      // Recent open entry - should NOT be returned
      await createEntry(env.DB, {
        message: "Recent",
        startedAt: 900,
        timezone: "UTC",
      });

      // Old closed entry - should NOT be returned
      const closed = await createEntry(env.DB, {
        message: "Closed",
        startedAt: 100,
        timezone: "UTC",
      });
      await closeEntry(env.DB, closed.id, 200);

      const results = await getStaleOpenEntries(env.DB, 500, 1000);
      expect(results).toHaveLength(1);
      expect(results[0].message).toBe("Stale");
    });

    it("excludes snoozed entries", async () => {
      const entry = await createEntry(env.DB, {
        message: "Snoozed",
        startedAt: 100,
        timezone: "UTC",
      });
      await snoozeEntry(env.DB, entry.id, 2000);

      const results = await getStaleOpenEntries(env.DB, 500, 1000);
      expect(results).toHaveLength(0);
    });

    it("includes entries with expired snooze", async () => {
      const entry = await createEntry(env.DB, {
        message: "Snooze expired",
        startedAt: 100,
        timezone: "UTC",
      });
      await snoozeEntry(env.DB, entry.id, 800);

      const results = await getStaleOpenEntries(env.DB, 500, 1000);
      expect(results).toHaveLength(1);
      expect(results[0].message).toBe("Snooze expired");
    });

    it("excludes recently reminded entries", async () => {
      const entry = await createEntry(env.DB, {
        message: "Just reminded",
        startedAt: 100,
        timezone: "UTC",
      });
      await updateReminder(env.DB, entry.id, 600);

      // olderThan=500 means last_reminded_at must be < 500 to be included
      const results = await getStaleOpenEntries(env.DB, 500, 1000);
      expect(results).toHaveLength(0);
    });

    it("includes entries reminded long ago", async () => {
      const entry = await createEntry(env.DB, {
        message: "Old reminder",
        startedAt: 100,
        timezone: "UTC",
      });
      await updateReminder(env.DB, entry.id, 200);

      const results = await getStaleOpenEntries(env.DB, 500, 1000);
      expect(results).toHaveLength(1);
    });
  });
});
