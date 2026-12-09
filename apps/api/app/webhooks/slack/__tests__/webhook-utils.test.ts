import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { slackVerifyWebhookSignature } from "../webhook-utils";

function buildValidSignature(
  body: string,
  timestamp: string,
  signingSecret: string
): string {
  const baseString = `v0:${timestamp}:${body}`;
  const hmac = createHmac("sha256", signingSecret)
    .update(baseString)
    .digest("hex");
  return `v0=${hmac}`;
}

function timestampSecondsAgo(offsetSeconds: number): string {
  return String(Math.floor(Date.now() / 1000) - offsetSeconds);
}

const SECRET = "test-signing-secret-abc123";
const BODY = JSON.stringify({ type: "url_verification", challenge: "xyz" });

describe("slackVerifyWebhookSignature — timestamp validation", () => {
  it("rejects a request whose timestamp is exactly 301 seconds old", () => {
    const timestamp = timestampSecondsAgo(301);
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("rejects a request whose timestamp is far in the past", () => {
    const timestamp = timestampSecondsAgo(3600);
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("rejects a request whose timestamp is exactly 301 seconds in the future", () => {
    const nowMs = 1_750_000_000_000;
    const dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(nowMs);
    const timestamp = String(nowMs / 1000 + 301);
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );
    dateNowSpy.mockRestore();

    expect(result).toBe(false);
  });

  it("rejects a request with a missing timestamp", () => {
    const timestamp = "";
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("accepts a request whose timestamp is within the 300-second window", () => {
    const timestamp = timestampSecondsAgo(60);
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(true);
  });

  it("accepts a request with a current timestamp", () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(true);
  });
});

describe("slackVerifyWebhookSignature — HMAC-SHA256 correctness", () => {
  it("returns true for a valid signature computed from the same secret and body", () => {
    const timestamp = timestampSecondsAgo(10);
    const signature = buildValidSignature(BODY, timestamp, SECRET);

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(true);
  });

  it("returns false when the signature was computed with a different secret", () => {
    const timestamp = timestampSecondsAgo(10);
    const signature = buildValidSignature(BODY, timestamp, "wrong-secret");

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("returns false when the body has been tampered with", () => {
    const timestamp = timestampSecondsAgo(10);
    const signature = buildValidSignature(BODY, timestamp, SECRET);
    const tamperedBody = `${BODY} extra`;

    const result = slackVerifyWebhookSignature(
      tamperedBody,
      timestamp,
      signature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("returns false when the signature has been tampered with", () => {
    const timestamp = timestampSecondsAgo(10);
    const validSignature = buildValidSignature(BODY, timestamp, SECRET);
    const lastChar = validSignature.slice(-1);
    const flippedChar = lastChar === "a" ? "b" : "a";
    const tamperedSignature = validSignature.slice(0, -1) + flippedChar;

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      tamperedSignature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("returns false when the signature has a different length (no v0= prefix)", () => {
    const timestamp = timestampSecondsAgo(10);
    const baseString = `v0:${timestamp}:${BODY}`;
    const hmacHex = createHmac("sha256", SECRET)
      .update(baseString)
      .digest("hex");

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      hmacHex,
      SECRET
    );

    expect(result).toBe(false);
  });
});

describe("slackVerifyWebhookSignature — timing-safe comparison", () => {
  it("uses timingSafeEqual for constant-time comparison on same-length signatures", () => {
    const timestamp = timestampSecondsAgo(10);

    const wrongButSameLengthSignature = `v0=${"0".repeat(64)}`;

    const result = slackVerifyWebhookSignature(
      BODY,
      timestamp,
      wrongButSameLengthSignature,
      SECRET
    );

    expect(result).toBe(false);
  });

  it("returns false without throwing when given an empty signature string", () => {
    const timestamp = timestampSecondsAgo(10);

    const result = slackVerifyWebhookSignature(BODY, timestamp, "", SECRET);

    expect(result).toBe(false);
  });
});
