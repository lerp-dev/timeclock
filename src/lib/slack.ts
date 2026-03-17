const FIVE_MINUTES = 300;

/**
 * Verify a Slack request signature using HMAC-SHA256.
 * Returns false if headers are missing, timestamp is stale, or signature doesn't match.
 */
export async function verifySlackRequest(
  request: Request,
  signingSecret: string
): Promise<boolean> {
  const signature = request.headers.get("x-slack-signature");
  const timestamp = request.headers.get("x-slack-request-timestamp");

  if (!signature || !timestamp) {
    return false;
  }

  // Reject requests older than 5 minutes
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - parseInt(timestamp, 10)) > FIVE_MINUTES) {
    return false;
  }

  const body = await request.text();
  const sigBasestring = `v0:${timestamp}:${body}`;

  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(signingSecret),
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
  const expected = `v0=${hex}`;

  return expected === signature;
}

/**
 * Send a message via Slack's chat.postMessage API.
 */
export async function postMessage(
  token: string,
  channel: string,
  text: string,
  blocks?: any[]
): Promise<any> {
  const body: Record<string, any> = { channel, text };
  if (blocks) {
    body.blocks = blocks;
  }

  const response = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  return response.json();
}

/**
 * Open a modal via Slack's views.open API.
 */
export async function openModal(
  token: string,
  triggerId: string,
  view: any
): Promise<any> {
  const response = await fetch("https://slack.com/api/views.open", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ trigger_id: triggerId, view }),
  });

  return response.json();
}

/**
 * Update a message via Slack's chat.update API.
 */
export async function updateMessage(
  token: string,
  channel: string,
  ts: string,
  text: string,
  blocks?: any[]
): Promise<any> {
  const body: Record<string, any> = { channel, ts, text };
  if (blocks) {
    body.blocks = blocks;
  }

  const response = await fetch("https://slack.com/api/chat.update", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  return response.json();
}
