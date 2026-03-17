import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  verifySlackRequest,
  postMessage,
  openModal,
  updateMessage,
} from "./slack";

// Helper: compute a valid Slack signature using Web Crypto API
async function signRequest(
  secret: string,
  timestamp: string,
  body: string
): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBasestring = `v0:${timestamp}:${body}`;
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

describe("verifySlackRequest", () => {
  const signingSecret = "test_signing_secret_1234";
  const body = "token=xyzz0WbapA4vBCDEFasx0q6G&team_id=T1234";

  it("returns true for a valid signature with recent timestamp", async () => {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const signature = await signRequest(signingSecret, timestamp, body);

    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-signature": signature,
        "x-slack-request-timestamp": timestamp,
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(true);
  });

  it("returns false for an invalid signature", async () => {
    const timestamp = Math.floor(Date.now() / 1000).toString();

    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-signature": "v0=invalidsignaturehere",
        "x-slack-request-timestamp": timestamp,
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(false);
  });

  it("returns false for a timestamp older than 5 minutes", async () => {
    const oldTimestamp = (Math.floor(Date.now() / 1000) - 301).toString();
    const signature = await signRequest(signingSecret, oldTimestamp, body);

    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-signature": signature,
        "x-slack-request-timestamp": oldTimestamp,
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(false);
  });

  it("returns false when signature header is missing", async () => {
    const timestamp = Math.floor(Date.now() / 1000).toString();

    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-request-timestamp": timestamp,
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(false);
  });

  it("returns false when timestamp header is missing", async () => {
    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-signature": "v0=whatever",
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(false);
  });

  it("returns true for a timestamp exactly at the 5-minute boundary", async () => {
    const boundaryTimestamp = (
      Math.floor(Date.now() / 1000) - 300
    ).toString();
    const signature = await signRequest(
      signingSecret,
      boundaryTimestamp,
      body
    );

    const request = new Request("https://example.com/slack/commands", {
      method: "POST",
      body,
      headers: {
        "x-slack-signature": signature,
        "x-slack-request-timestamp": boundaryTimestamp,
      },
    });

    expect(await verifySlackRequest(request, signingSecret)).toBe(true);
  });
});

describe("postMessage", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ts: "1234567890.123456" }), {
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("sends a POST to chat.postMessage with correct headers and body", async () => {
    const result = await postMessage("xoxb-token", "#general", "Hello!");

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://slack.com/api/chat.postMessage");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(
      expect.objectContaining({
        Authorization: "Bearer xoxb-token",
        "Content-Type": "application/json",
      })
    );
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody.channel).toBe("#general");
    expect(parsedBody.text).toBe("Hello!");
    expect(parsedBody.blocks).toBeUndefined();
    expect(result).toEqual({ ok: true, ts: "1234567890.123456" });
  });

  it("includes blocks when provided", async () => {
    const blocks = [{ type: "section", text: { type: "mrkdwn", text: "Hi" } }];
    await postMessage("xoxb-token", "#general", "Hello!", blocks);

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody.blocks).toEqual(blocks);
  });
});

describe("openModal", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, view: { id: "V123" } }), {
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("sends a POST to views.open with correct headers and body", async () => {
    const view = { type: "modal", title: { type: "plain_text", text: "Test" } };
    const result = await openModal("xoxb-token", "trigger-123", view);

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://slack.com/api/views.open");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(
      expect.objectContaining({
        Authorization: "Bearer xoxb-token",
        "Content-Type": "application/json",
      })
    );
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody.trigger_id).toBe("trigger-123");
    expect(parsedBody.view).toEqual(view);
    expect(result).toEqual({ ok: true, view: { id: "V123" } });
  });
});

describe("updateMessage", () => {
  let fetchSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ok: true, ts: "1234567890.123456" }), {
        headers: { "Content-Type": "application/json" },
      })
    );
  });

  afterEach(() => {
    fetchSpy.mockRestore();
  });

  it("sends a POST to chat.update with correct headers and body", async () => {
    const result = await updateMessage(
      "xoxb-token",
      "#general",
      "1234567890.123456",
      "Updated!"
    );

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://slack.com/api/chat.update");
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual(
      expect.objectContaining({
        Authorization: "Bearer xoxb-token",
        "Content-Type": "application/json",
      })
    );
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody.channel).toBe("#general");
    expect(parsedBody.ts).toBe("1234567890.123456");
    expect(parsedBody.text).toBe("Updated!");
    expect(parsedBody.blocks).toBeUndefined();
    expect(result).toEqual({ ok: true, ts: "1234567890.123456" });
  });

  it("includes blocks when provided", async () => {
    const blocks = [{ type: "section", text: { type: "mrkdwn", text: "Hi" } }];
    await updateMessage(
      "xoxb-token",
      "#general",
      "1234567890.123456",
      "Updated!",
      blocks
    );

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    const parsedBody = JSON.parse(init.body as string);
    expect(parsedBody.blocks).toEqual(blocks);
  });
});
