import { describe, it, expect, beforeEach } from "vitest";
import { SELF, env } from "cloudflare:test";

const SIGNING_SECRET = "test-signing-secret";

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

/**
 * Generate a valid Slack request signature for testing.
 */
async function signRequest(
  body: string,
  timestamp: string,
  secret: string
): Promise<string> {
  const encoder = new TextEncoder();
  const sigBasestring = `v0:${timestamp}:${body}`;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(sigBasestring)
  );
  const hex = [...new Uint8Array(signatureBuffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `v0=${hex}`;
}

function currentTimestamp(): string {
  return Math.floor(Date.now() / 1000).toString();
}

async function makeSignedRequest(
  url: string,
  body: string
): Promise<Response> {
  const ts = currentTimestamp();
  const sig = await signRequest(body, ts, SIGNING_SECRET);
  return SELF.fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      "x-slack-request-timestamp": ts,
      "x-slack-signature": sig,
    },
    body,
  });
}

describe("Router", () => {
  beforeEach(async () => {
    await setupSchema(env.DB);
  });

  it("returns 404 for unknown routes", async () => {
    const response = await SELF.fetch("https://example.com/unknown");
    expect(response.status).toBe(404);
  });

  it("returns 404 for GET to /slack/commands", async () => {
    const response = await SELF.fetch("https://example.com/slack/commands");
    expect(response.status).toBe(404);
  });

  it("returns 401 for missing Slack signature on /slack/commands", async () => {
    const response = await SELF.fetch("https://example.com/slack/commands", {
      method: "POST",
      body: "command=%2Fclockin&text=",
    });
    expect(response.status).toBe(401);
  });

  it("returns 401 for invalid Slack signature on /slack/commands", async () => {
    const response = await SELF.fetch("https://example.com/slack/commands", {
      method: "POST",
      headers: {
        "x-slack-request-timestamp": currentTimestamp(),
        "x-slack-signature": "v0=invalid",
      },
      body: "command=%2Fclockin&text=",
    });
    expect(response.status).toBe(401);
  });

  it("returns 401 for missing Slack signature on /slack/interactions", async () => {
    const response = await SELF.fetch(
      "https://example.com/slack/interactions",
      {
        method: "POST",
        body: "payload=%7B%7D",
      }
    );
    expect(response.status).toBe(401);
  });

  it("returns 401 for invalid Slack signature on /slack/interactions", async () => {
    const response = await SELF.fetch(
      "https://example.com/slack/interactions",
      {
        method: "POST",
        headers: {
          "x-slack-request-timestamp": currentTimestamp(),
          "x-slack-signature": "v0=invalid",
        },
        body: "payload=%7B%7D",
      }
    );
    expect(response.status).toBe(401);
  });

  it("dispatches /clockin command", async () => {
    const body = "command=%2Fclockin&text=hello";
    const response = await makeSignedRequest(
      "https://example.com/slack/commands",
      body
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as any;
    expect(json.text).toContain("hello");
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });

  it("dispatches /clockout command", async () => {
    // First clock in so there's an open entry to close
    const clockinBody = "command=%2Fclockin&text=working";
    await makeSignedRequest(
      "https://example.com/slack/commands",
      clockinBody
    );

    const body = "command=%2Fclockout&text=";
    const response = await makeSignedRequest(
      "https://example.com/slack/commands",
      body
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as any;
    expect(json.text).toBeDefined();
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });

  it("dispatches /timesheet command", async () => {
    const body = "command=%2Ftimesheet&text=week";
    const response = await makeSignedRequest(
      "https://example.com/slack/commands",
      body
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as any;
    expect(json.text).toBeDefined();
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });

  it("dispatches /config-clock command", async () => {
    const body = "command=%2Fconfig-clock&text=tz";
    const response = await makeSignedRequest(
      "https://example.com/slack/commands",
      body
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as any;
    expect(json.text).toBeDefined();
    expect(response.headers.get("Content-Type")).toBe("application/json");
  });

  it("returns unknown command for unrecognized commands", async () => {
    const body = "command=%2Ffoo&text=";
    const response = await makeSignedRequest(
      "https://example.com/slack/commands",
      body
    );
    expect(response.status).toBe(200);
    const json = (await response.json()) as any;
    expect(json.text).toContain("Unknown command");
  });

  it("dispatches interaction payloads", async () => {
    const payload = JSON.stringify({ type: "block_actions", actions: [] });
    const body = `payload=${encodeURIComponent(payload)}`;
    const response = await makeSignedRequest(
      "https://example.com/slack/interactions",
      body
    );
    expect(response.status).toBe(200);
  });
});
