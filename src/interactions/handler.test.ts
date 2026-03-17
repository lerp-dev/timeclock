import { describe, it, expect, beforeEach, vi } from "vitest";
import { env } from "cloudflare:test";
import { handleInteraction } from "./handler";
import {
  createEntry,
  getEntryById,
  getTagsForEntry,
  addTags,
  getOpenEntry,
} from "../db/queries";
import * as slack from "../lib/slack";

const SCHEMA = `
CREATE TABLE entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  message TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  ended_at INTEGER,
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  last_reminded_at INTEGER,
  snoozed_until INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE entry_tags (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  tag TEXT NOT NULL,
  PRIMARY KEY (entry_id, tag)
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;
const TOKEN = "xoxb-test-token";

vi.mock("../lib/slack", () => ({
  openModal: vi.fn().mockResolvedValue({ ok: true }),
  updateMessage: vi.fn().mockResolvedValue({ ok: true }),
  postMessage: vi.fn().mockResolvedValue({ ok: true }),
  verifySlackRequest: vi.fn(),
}));

async function applySchema(db: D1Database) {
  await db.prepare("DROP TABLE IF EXISTS entry_tags").run();
  await db.prepare("DROP TABLE IF EXISTS entries").run();
  await db.prepare("DROP TABLE IF EXISTS settings").run();
  for (const stmt of SCHEMA.split(";").filter((s) => s.trim())) {
    await db.prepare(stmt).run();
  }
}

async function createTestEntry(
  db: D1Database,
  overrides: Partial<{
    message: string;
    startedAt: number;
    timezone: string;
  }> = {}
) {
  return createEntry(db, {
    message: overrides.message ?? "Test task",
    startedAt: overrides.startedAt ?? 1710000000,
    timezone: overrides.timezone ?? "America/New_York",
  });
}

describe("handleInteraction", () => {
  beforeEach(async () => {
    await applySchema(env.DB);
    vi.clearAllMocks();
  });

  describe("block_actions", () => {
    it("delete_entry — deletes entry from DB", async () => {
      const entry = await createTestEntry(env.DB);

      const payload = {
        type: "block_actions",
        actions: [{ action_id: "delete_entry", value: String(entry.id) }],
        trigger_id: "trigger-123",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);

      const body = await response.text();
      expect(body).toBe("");

      const deleted = await getEntryById(env.DB, entry.id);
      expect(deleted).toBeNull();
    });

    it("edit_entry — fetches entry and calls openModal with correct pre-filled data", async () => {
      const entry = await createTestEntry(env.DB, {
        message: "Working on feature",
        startedAt: 1710000000,
        timezone: "America/New_York",
      });
      await addTags(env.DB, entry.id, ["project", "feature"]);

      const payload = {
        type: "block_actions",
        actions: [{ action_id: "edit_entry", value: String(entry.id) }],
        trigger_id: "trigger-456",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);

      expect(slack.openModal).toHaveBeenCalledOnce();
      const [calledToken, calledTriggerId, calledView] = (
        slack.openModal as any
      ).mock.calls[0];
      expect(calledToken).toBe(TOKEN);
      expect(calledTriggerId).toBe("trigger-456");
      expect(calledView.callback_id).toBe("edit_entry_modal");

      const metadata = JSON.parse(calledView.private_metadata);
      expect(metadata.entry_id).toBe(entry.id);

      // Check that blocks contain the expected block types
      const blockIds = calledView.blocks.map((b: any) => b.block_id);
      expect(blockIds).toContain("start_date");
      expect(blockIds).toContain("start_time");
      expect(blockIds).toContain("end_date");
      expect(blockIds).toContain("end_time");
      expect(blockIds).toContain("message");
      expect(blockIds).toContain("timezone");
      expect(blockIds).toContain("tags");

      // Check tags are pre-filled as "#tag1 #tag2"
      const tagsBlock = calledView.blocks.find(
        (b: any) => b.block_id === "tags"
      );
      const tagsInitialValue =
        tagsBlock.element.initial_value;
      expect(tagsInitialValue).toBe("#feature #project");
    });

    it("clockout_now — closes entry and updates message", async () => {
      const entry = await createTestEntry(env.DB);

      const payload = {
        type: "block_actions",
        actions: [{ action_id: "clockout_now", value: String(entry.id) }],
        trigger_id: "trigger-789",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const beforeTime = Math.floor(Date.now() / 1000);
      const response = await handleInteraction(env.DB, payload, TOKEN);
      const afterTime = Math.floor(Date.now() / 1000);

      expect(response.status).toBe(200);

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.ended_at).toBeGreaterThanOrEqual(beforeTime);
      expect(updated!.ended_at).toBeLessThanOrEqual(afterTime);

      expect(slack.updateMessage).toHaveBeenCalledOnce();
      const [, , , text] = (slack.updateMessage as any).mock.calls[0];
      expect(text).toContain("Clocked out");
    });

    it("clockout_at — opens modal with time picker", async () => {
      const entry = await createTestEntry(env.DB);

      const payload = {
        type: "block_actions",
        actions: [{ action_id: "clockout_at", value: String(entry.id) }],
        trigger_id: "trigger-101",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);

      expect(slack.openModal).toHaveBeenCalledOnce();
      const [, , view] = (slack.openModal as any).mock.calls[0];
      expect(view.callback_id).toBe("clockout_at_modal");

      const metadata = JSON.parse(view.private_metadata);
      expect(metadata.entry_id).toBe(entry.id);

      const blockIds = view.blocks.map((b: any) => b.block_id);
      expect(blockIds).toContain("end_date");
      expect(blockIds).toContain("end_time");
    });

    it("still_working — sets snoozed_until", async () => {
      const entry = await createTestEntry(env.DB);

      const payload = {
        type: "block_actions",
        actions: [{ action_id: "still_working", value: String(entry.id) }],
        trigger_id: "trigger-102",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const beforeTime = Math.floor(Date.now() / 1000);
      const response = await handleInteraction(env.DB, payload, TOKEN);
      const afterTime = Math.floor(Date.now() / 1000);

      expect(response.status).toBe(200);

      const updated = await getEntryById(env.DB, entry.id);
      const threeHours = 3 * 60 * 60;
      expect(updated!.snoozed_until).toBeGreaterThanOrEqual(
        beforeTime + threeHours
      );
      expect(updated!.snoozed_until).toBeLessThanOrEqual(
        afterTime + threeHours
      );

      expect(slack.updateMessage).toHaveBeenCalledOnce();
      const [, , , text] = (slack.updateMessage as any).mock.calls[0];
      expect(text).toContain("Snoozed");
    });

    it("unknown action — returns 200 (no-op)", async () => {
      const payload = {
        type: "block_actions",
        actions: [{ action_id: "unknown_action", value: "123" }],
        trigger_id: "trigger-999",
        channel: { id: "C123" },
        message: { ts: "1234567890.123456" },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);
    });
  });

  describe("view_submission", () => {
    it("edit_entry_modal — updates entry and tags", async () => {
      const entry = await createTestEntry(env.DB, {
        message: "Old message",
        startedAt: 1710000000,
        timezone: "America/New_York",
      });
      await addTags(env.DB, entry.id, ["old-tag"]);

      const payload = {
        type: "view_submission",
        view: {
          callback_id: "edit_entry_modal",
          private_metadata: JSON.stringify({ entry_id: entry.id }),
          state: {
            values: {
              start_date: {
                start_date_value: {
                  selected_date: "2024-03-10",
                },
              },
              start_time: {
                start_time_value: {
                  selected_time: "14:00",
                },
              },
              end_date: {
                end_date_value: {
                  selected_date: "2024-03-10",
                },
              },
              end_time: {
                end_time_value: {
                  selected_time: "17:30",
                },
              },
              message: {
                message_value: {
                  value: "Updated message",
                },
              },
              timezone: {
                timezone_value: {
                  value: "America/New_York",
                },
              },
              tags: {
                tags_value: {
                  value: "#new-tag #another",
                },
              },
            },
          },
        },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect((body as any).response_action).toBe("clear");

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.message).toBe("Updated message");
      expect(updated!.timezone).toBe("America/New_York");
      expect(updated!.ended_at).not.toBeNull();

      const tags = await getTagsForEntry(env.DB, entry.id);
      expect(tags).toContain("new-tag");
      expect(tags).toContain("another");
      expect(tags).not.toContain("old-tag");
    });

    it("edit_entry_modal — handles empty end time (open entry)", async () => {
      const entry = await createTestEntry(env.DB);

      const payload = {
        type: "view_submission",
        view: {
          callback_id: "edit_entry_modal",
          private_metadata: JSON.stringify({ entry_id: entry.id }),
          state: {
            values: {
              start_date: {
                start_date_value: { selected_date: "2024-03-10" },
              },
              start_time: {
                start_time_value: { selected_time: "09:00" },
              },
              end_date: {
                end_date_value: { selected_date: null },
              },
              end_time: {
                end_time_value: { selected_time: null },
              },
              message: {
                message_value: { value: "Still working" },
              },
              timezone: {
                timezone_value: { value: "America/New_York" },
              },
              tags: {
                tags_value: { value: "" },
              },
            },
          },
        },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.message).toBe("Still working");
      expect(updated!.ended_at).toBeNull();
    });

    it("clockout_at_modal — closes entry at specified time", async () => {
      const entry = await createTestEntry(env.DB, {
        timezone: "America/New_York",
      });

      const payload = {
        type: "view_submission",
        view: {
          callback_id: "clockout_at_modal",
          private_metadata: JSON.stringify({ entry_id: entry.id }),
          state: {
            values: {
              end_date: {
                end_date_value: {
                  selected_date: "2024-03-10",
                },
              },
              end_time: {
                end_time_value: {
                  selected_time: "17:00",
                },
              },
            },
          },
        },
      };

      const response = await handleInteraction(env.DB, payload, TOKEN);
      expect(response.status).toBe(200);
      const body = await response.json();
      expect((body as any).response_action).toBe("clear");

      const updated = await getEntryById(env.DB, entry.id);
      expect(updated!.ended_at).not.toBeNull();
      // 2024-03-10 17:00 EDT (UTC-4) = 2024-03-10 21:00 UTC = epoch 1710104400
      expect(updated!.ended_at).toBe(1710104400);
    });
  });
});
