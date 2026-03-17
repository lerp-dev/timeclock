import {
  getEntryById,
  deleteEntry,
  closeEntry,
  updateEntry,
  snoozeEntry,
  getTagsForEntry,
  addTags,
} from "../db/queries";
import { openModal, updateMessage } from "../lib/slack";
import { parseTags } from "../lib/tags";
import {
  buildEditEntryModal,
  buildClockoutAtModal,
  dateTimeToEpoch,
} from "./modals";

export async function handleInteraction(
  db: D1Database,
  payload: any,
  token: string
): Promise<Response> {
  if (payload.type === "block_actions") {
    return handleBlockActions(db, payload, token);
  }

  if (payload.type === "view_submission") {
    return handleViewSubmission(db, payload, token);
  }

  // Unknown interaction type — no-op
  return new Response("", { status: 200 });
}

async function handleBlockActions(
  db: D1Database,
  payload: any,
  token: string
): Promise<Response> {
  const action = payload.actions?.[0];
  if (!action) {
    return new Response("", { status: 200 });
  }

  let actionId = action.action_id;
  let entryId: number;
  const triggerId = payload.trigger_id;
  const channel = payload.channel?.id;
  const messageTs = payload.message?.ts;

  // Handle overflow menu — value is "edit:123" or "delete:123"
  if (actionId === "entry_overflow") {
    const selected = action.selected_option?.value ?? "";
    const [overflowAction, id] = selected.split(":");
    entryId = parseInt(id, 10);
    actionId = overflowAction === "edit" ? "edit_entry" : "delete_entry";
  } else {
    entryId = parseInt(action.value, 10);
  }

  switch (actionId) {
    case "delete_entry": {
      await deleteEntry(db, entryId);
      return new Response("", { status: 200 });
    }

    case "edit_entry": {
      const entry = await getEntryById(db, entryId);
      if (!entry) {
        return new Response("", { status: 200 });
      }
      const tags = await getTagsForEntry(db, entryId);
      const view = buildEditEntryModal(entry, tags);
      await openModal(token, triggerId, view);
      return new Response("", { status: 200 });
    }

    case "clockout_now": {
      const now = Math.floor(Date.now() / 1000);
      await closeEntry(db, entryId, now);
      if (channel && messageTs) {
        await updateMessage(token, channel, messageTs, "Clocked out.");
      }
      return new Response("", { status: 200 });
    }

    case "clockout_at": {
      const entry = await getEntryById(db, entryId);
      if (!entry) {
        return new Response("", { status: 200 });
      }
      const view = buildClockoutAtModal(entry);
      await openModal(token, triggerId, view);
      return new Response("", { status: 200 });
    }

    case "still_working": {
      const threeHours = 3 * 60 * 60;
      const now = Math.floor(Date.now() / 1000);
      await snoozeEntry(db, entryId, now + threeHours);
      if (channel && messageTs) {
        await updateMessage(
          token,
          channel,
          messageTs,
          "Snoozed for 3 hours."
        );
      }
      return new Response("", { status: 200 });
    }

    default:
      return new Response("", { status: 200 });
  }
}

async function handleViewSubmission(
  db: D1Database,
  payload: any,
  token: string
): Promise<Response> {
  const callbackId = payload.view?.callback_id;

  switch (callbackId) {
    case "edit_entry_modal": {
      const metadata = JSON.parse(payload.view.private_metadata);
      const entryId = metadata.entry_id;
      const values = payload.view.state.values;

      const startDate = values.start_date.start_date_value.selected_date;
      const startTime = values.start_time.start_time_value.selected_time;
      const endDate = values.end_date.end_date_value.selected_date;
      const endTime = values.end_time.end_time_value.selected_time;
      const message = values.message.message_value.value;
      const timezone = values.timezone.timezone_value.value;
      const tagsRaw = values.tags.tags_value.value || "";

      const startedAt = dateTimeToEpoch(startDate, startTime, timezone);
      const endedAt =
        endDate && endTime
          ? dateTimeToEpoch(endDate, endTime, timezone)
          : null;

      await updateEntry(db, entryId, {
        message,
        started_at: startedAt,
        ended_at: endedAt,
        timezone,
      });

      // Delete old tags and add new ones
      await db
        .prepare("DELETE FROM entry_tags WHERE entry_id = ?")
        .bind(entryId)
        .run();

      const { tags } = parseTags(tagsRaw);
      if (tags.length > 0) {
        await addTags(db, entryId, tags);
      }

      return new Response(JSON.stringify({ response_action: "clear" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    case "clockout_at_modal": {
      const metadata = JSON.parse(payload.view.private_metadata);
      const entryId = metadata.entry_id;
      const entry = await getEntryById(db, entryId);
      if (!entry) {
        return new Response("", { status: 200 });
      }

      const values = payload.view.state.values;
      const endDate = values.end_date.end_date_value.selected_date;
      const endTime = values.end_time.end_time_value.selected_time;
      const endedAt = dateTimeToEpoch(endDate, endTime, entry.timezone);

      await closeEntry(db, entryId, endedAt);

      return new Response(JSON.stringify({ response_action: "clear" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    default:
      return new Response("", { status: 200 });
  }
}
