import { verifySlackRequest } from "./lib/slack";
import { handleClockIn } from "./commands/clockin";
import { handleClockOut } from "./commands/clockout";
import { handleTimesheet } from "./commands/timesheet";
import { handleConfig } from "./commands/config";
import { handleInteraction } from "./interactions/handler";
import { checkReminders } from "./cron/reminder";
import { sendReport } from "./cron/report";

export interface Env {
  DB: D1Database;
  SLACK_SIGNING_SECRET: string;
  SLACK_BOT_TOKEN: string;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/slack/commands") {
      // Clone so verifySlackRequest can consume the body, then we re-read from clone
      const [verifyReq, bodyReq] = [request.clone(), request.clone()];
      const valid = await verifySlackRequest(verifyReq, env.SLACK_SIGNING_SECRET);
      if (!valid) {
        return new Response("Unauthorized", { status: 401 });
      }

      const bodyText = await bodyReq.text();
      const params = new URLSearchParams(bodyText);
      const command = params.get("command") || "";
      const text = params.get("text") || "";

      let response;
      switch (command) {
        case "/clockin":
          response = await handleClockIn(env.DB, text, env.SLACK_BOT_TOKEN);
          break;
        case "/clockout":
          response = await handleClockOut(env.DB, text, env.SLACK_BOT_TOKEN);
          break;
        case "/timesheet":
          response = await handleTimesheet(env.DB, text, env.SLACK_BOT_TOKEN);
          break;
        case "/config-clock":
          response = await handleConfig(env.DB, text, env.SLACK_BOT_TOKEN);
          break;
        default:
          response = { response_type: "ephemeral" as const, text: `Unknown command: ${command}` };
      }

      return new Response(JSON.stringify(response), {
        headers: { "Content-Type": "application/json" },
      });
    }

    if (request.method === "POST" && url.pathname === "/slack/interactions") {
      const [verifyReq, bodyReq] = [request.clone(), request.clone()];
      const valid = await verifySlackRequest(verifyReq, env.SLACK_SIGNING_SECRET);
      if (!valid) {
        return new Response("Unauthorized", { status: 401 });
      }

      const bodyText = await bodyReq.text();
      const params = new URLSearchParams(bodyText);
      const payloadStr = params.get("payload") || "{}";
      const payload = JSON.parse(payloadStr);

      return await handleInteraction(env.DB, payload, env.SLACK_BOT_TOKEN);
    }

    return new Response("Not Found", { status: 404 });
  },

  async scheduled(event: ScheduledEvent, env: Env, ctx: ExecutionContext): Promise<void> {
    switch (event.cron) {
      case "*/15 * * * *":
        await checkReminders(env);
        break;
      case "0 0 * * *":
        await sendReport(env);
        break;
    }
  },
};
