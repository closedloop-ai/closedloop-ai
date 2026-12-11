import { createHash, createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockEnv, mockHeaders, mockLogFlush, mockLogWarn, mockSvixVerify } =
  vi.hoisted(() => ({
    mockEnv: {
      CLERK_WEBHOOK_SECRET: "whsec_test",
      SLACK_SIGNING_SECRET: "slack-signing-secret",
    },
    mockHeaders: vi.fn(),
    mockLogFlush: vi.fn(async () => undefined),
    mockLogWarn: vi.fn(),
    mockSvixVerify: vi.fn(),
  }));

vi.mock("@/env", () => ({ env: mockEnv }));

vi.mock("next/headers", () => ({ headers: mockHeaders }));

vi.mock("@repo/observability/log", () => ({
  log: {
    error: vi.fn(),
    flush: mockLogFlush,
    info: vi.fn(),
    warn: mockLogWarn,
  },
}));

vi.mock("@repo/github", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@repo/github")>()),
  verifyWebhookSignature: vi.fn(),
}));

vi.mock("svix", () => ({
  Webhook: class {
    verify = mockSvixVerify;
  },
}));

vi.mock("@repo/analytics/server", () => ({
  analytics: { shutdown: vi.fn() },
}));

vi.mock("@/app/webhooks/slack/handlers", () => ({
  handleCreateIdea: vi.fn(async () => ({ text: "created" })),
  handleGetStatus: vi.fn(async () => ({ text: "status" })),
}));

vi.mock("@/app/webhooks/auth/auth-hooks", () => ({
  handleOrganizationCreated: vi.fn(),
  handleOrganizationDeleted: vi.fn(),
  handleOrganizationMembershipCreated: vi.fn(),
  handleOrganizationMembershipDeleted: vi.fn(),
  handleOrganizationMembershipUpdated: vi.fn(),
  handleOrganizationUpdated: vi.fn(),
  handleUserCreated: vi.fn(),
  handleUserDeleted: vi.fn(),
  handleUserUpdated: vi.fn(),
}));

import { verifyWebhookSignature } from "@repo/github";
import { log } from "@repo/observability/log";
import {
  countedEndlessBody,
  maxPullForCap,
  streamRequest,
} from "@/__tests__/utils/bounded-body.test-helpers";
import { POST as authPost } from "@/app/webhooks/auth/route";
import { POST as githubPost } from "@/app/webhooks/github/route";
import { POST as slackPost } from "@/app/webhooks/slack/route";
import { slackVerifyWebhookSignature } from "@/app/webhooks/slack/webhook-utils";
import {
  CLERK_WEBHOOK_MAX_BYTES,
  GITHUB_WEBHOOK_MAX_BYTES,
  readVerifiableWebhookBody,
  SLACK_WEBHOOK_MAX_BYTES,
} from "@/app/webhooks/webhook-body";
import {
  REQUEST_BODY_OVER_CAP_EVENT,
  REQUEST_COMPLETED_EVENT,
} from "@/lib/route-utils";

const PAYLOAD_TOO_LARGE = 413;
const UNAUTHORIZED = 401;
const SLACK_TIMESTAMP = "1787439480";
const PINNED_CLOCK_MS = Number(SLACK_TIMESTAMP) * 1000;
const OVER_CAP_BODY = { message: "Request body too large", ok: false };
const GITHUB_ENV_KEYS = [
  "GITHUB_APP_ID",
  "GITHUB_APP_PRIVATE_KEY",
  "GITHUB_APP_WEBHOOK_SECRET",
];

const GITHUB_ENV_BEFORE_SUITE = readGitHubEnv();
let githubEnvBeforeTest = GITHUB_ENV_BEFORE_SUITE;

afterEach(() => {
  vi.useRealTimers();
  restoreGitHubEnv(githubEnvBeforeTest);
});

describe("webhook receivers bound the pre-verification body read", () => {
  beforeEach(armConfiguredReceivers);

  it("hands GitHub an at-cap body through to signature verification, byte for byte", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ "x-hub-signature-256": "sha256=deadbeef" })
    );
    const body = padTo(GITHUB_WEBHOOK_MAX_BYTES);

    const response = await githubPost(makeRequest("github", body));

    expect(response.status).toBe(UNAUTHORIZED);
    expect(verifyWebhookSignature).toHaveBeenCalledTimes(1);
    expect(receivedBodyDigest(vi.mocked(verifyWebhookSignature))).toBe(
      sha256(body)
    );
    expect(overCapWarnings()).toHaveLength(0);
  });

  it("refuses a GitHub body one byte over the cap before verification runs", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ "x-hub-signature-256": "sha256=deadbeef" })
    );

    const response = await githubPost(
      makeRequest("github", padTo(GITHUB_WEBHOOK_MAX_BYTES + 1))
    );

    expect(response.status).toBe(PAYLOAD_TOO_LARGE);
    await expect(response.json()).resolves.toEqual(OVER_CAP_BODY);
    expect(verifyWebhookSignature).not.toHaveBeenCalled();
    expect(overCapWarnings()).toEqual([
      {
        maxBytes: GITHUB_WEBHOOK_MAX_BYTES,
        method: "POST",
        path: "/webhooks/github",
      },
    ]);
    expect(requestCompletedRecords()).toEqual([
      expect.objectContaining({
        path: "/webhooks/github",
        status_code: PAYLOAD_TOO_LARGE,
      }),
    ]);
  });

  it("hands Clerk an at-cap body through to svix verification, byte for byte", async () => {
    mockHeaders.mockResolvedValue(svixHeaders());
    const body = padTo(CLERK_WEBHOOK_MAX_BYTES);

    const response = await authPost(makeRequest("auth", body));

    expect(response.status).toBe(400);
    expect(mockSvixVerify).toHaveBeenCalledTimes(1);
    expect(receivedBodyDigest(mockSvixVerify)).toBe(sha256(body));
    expect(overCapWarnings()).toHaveLength(0);
  });

  it("refuses a Clerk body one byte over the cap before verification runs", async () => {
    mockHeaders.mockResolvedValue(svixHeaders());

    const response = await authPost(
      makeRequest("auth", padTo(CLERK_WEBHOOK_MAX_BYTES + 1))
    );

    expect(response.status).toBe(PAYLOAD_TOO_LARGE);
    await expect(response.json()).resolves.toEqual(OVER_CAP_BODY);
    expect(mockSvixVerify).not.toHaveBeenCalled();
    expect(overCapWarnings()).toEqual([
      {
        maxBytes: CLERK_WEBHOOK_MAX_BYTES,
        method: "POST",
        path: "/webhooks/auth",
      },
    ]);
    expect(requestCompletedRecords()).toEqual([
      expect.objectContaining({
        path: "/webhooks/auth",
        status_code: PAYLOAD_TOO_LARGE,
      }),
    ]);
  });

  it("verifies a real Slack signature over an at-cap body end to end", async () => {
    const body = padTo(SLACK_WEBHOOK_MAX_BYTES, "command=%2Funknown&text=");
    mockHeaders.mockResolvedValue(
      new Headers({
        "x-slack-request-timestamp": SLACK_TIMESTAMP,
        "x-slack-signature": slackSignature(body),
      })
    );
    vi.setSystemTime(Number(SLACK_TIMESTAMP) * 1000);

    const response = await slackPost(makeRequest("slack", body));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ ok: true });
    expect(overCapWarnings()).toHaveLength(0);
  });

  it("refuses a Slack body one byte over the cap before verification runs", async () => {
    const body = padTo(SLACK_WEBHOOK_MAX_BYTES + 1, "command=%2Funknown&text=");
    mockHeaders.mockResolvedValue(
      new Headers({
        "x-slack-request-timestamp": SLACK_TIMESTAMP,
        "x-slack-signature": slackSignature(body),
      })
    );
    vi.setSystemTime(Number(SLACK_TIMESTAMP) * 1000);

    const response = await slackPost(makeRequest("slack", body));

    expect(response.status).toBe(PAYLOAD_TOO_LARGE);
    await expect(response.json()).resolves.toEqual(OVER_CAP_BODY);
    expect(overCapWarnings()).toEqual([
      {
        maxBytes: SLACK_WEBHOOK_MAX_BYTES,
        method: "POST",
        path: "/webhooks/slack",
      },
    ]);
    expect(requestCompletedRecords()).toEqual([
      expect.objectContaining({
        path: "/webhooks/slack",
        status_code: PAYLOAD_TOO_LARGE,
      }),
    ]);
  });

  it("cancels an endless body instead of buffering it", async () => {
    const cap = 65_536;
    const endless = countedEndlessBody(cap);

    const result = await readVerifiableWebhookBody(
      streamRequest("https://api.test/webhooks/github", endless.body),
      cap
    );

    expect(result.response?.status).toBe(PAYLOAD_TOO_LARGE);
    await expect(result.response?.json()).resolves.toEqual(OVER_CAP_BODY);
    expect(endless.cancelled()).toBe(true);
    expect(endless.bytesPulled()).toBeLessThanOrEqual(maxPullForCap(cap));
  });

  it.each([
    ["a leading UTF-8 BOM", [0xef, 0xbb, 0xbf, 0x7b, 0x7d]],
    ["an invalid byte sequence", [0x7b, 0xff, 0xfe, 0x7d]],
    ["a truncated multi-byte sequence", [0x7b, 0xe2, 0x82, 0x7d]],
  ])("decodes %s exactly as request.text() would", async (_label, bytes) => {
    const payload = new Uint8Array(bytes);
    const expected = await new Request("https://api.test/webhooks/github", {
      method: "POST",
      body: payload,
    }).text();

    const result = await readVerifiableWebhookBody(
      new Request("https://api.test/webhooks/github", {
        method: "POST",
        body: payload,
      }),
      10_000
    );

    expect(result.body).toBe(expected);
  });

  it("preserves multi-byte characters split across stream chunks", async () => {
    const payload = `{"note":"${"é🎈ü".repeat(4096)}"}`;
    const request = new Request("https://api.test/webhooks/github", {
      method: "POST",
      body: payload,
    });

    const result = await readVerifiableWebhookBody(request, 10_000_000);

    expect(result.response).toBeNull();
    expect(result.body).toBe(payload);
    expect(sha256(result.body ?? "")).toBe(sha256(payload));
  });
});

function makeRequest(provider: string, body: string): Request {
  return new Request(`https://api.test/webhooks/${provider}`, {
    method: "POST",
    body,
  });
}

function padTo(byteLength: number, prefix = ""): string {
  return `${prefix}${"a".repeat(byteLength - prefix.length)}`;
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function slackSignature(body: string): string {
  const digest = createHmac("sha256", mockEnv.SLACK_SIGNING_SECRET)
    .update(`v0:${SLACK_TIMESTAMP}:${body}`)
    .digest("hex");
  return `v0=${digest}`;
}

function svixHeaders(): Headers {
  return new Headers({
    "svix-id": "msg_1",
    "svix-signature": "v1,deadbeef",
    "svix-timestamp": SLACK_TIMESTAMP,
  });
}

function receivedBodyDigest(mock: { mock: { calls: unknown[][] } }): string {
  return sha256(mock.mock.calls[0][0] as string);
}

function overCapWarnings(): unknown[] {
  return mockLogWarn.mock.calls
    .filter(([event]) => event === REQUEST_BODY_OVER_CAP_EVENT)
    .map(([, metadata]) => metadata);
}

function requestCompletedRecords(): unknown[] {
  return vi
    .mocked(log.info)
    .mock.calls.filter(([event]) => event === REQUEST_COMPLETED_EVENT)
    .map(([, fields]) => fields);
}

function readGitHubEnv(): Record<string, string | undefined> {
  const snapshot: Record<string, string | undefined> = {};
  for (const key of GITHUB_ENV_KEYS) {
    snapshot[key] = process.env[key];
  }
  return snapshot;
}

function restoreGitHubEnv(snapshot: Record<string, string | undefined>): void {
  for (const key of GITHUB_ENV_KEYS) {
    const value = snapshot[key];
    if (value === undefined) {
      Reflect.deleteProperty(process.env, key);
    } else {
      process.env[key] = value;
    }
  }
}

function armConfiguredReceivers(): void {
  vi.clearAllMocks();
  githubEnvBeforeTest = readGitHubEnv();
  process.env.GITHUB_APP_ID = "app-id";
  process.env.GITHUB_APP_PRIVATE_KEY = "private-key";
  process.env.GITHUB_APP_WEBHOOK_SECRET = "webhook-secret";
  mockEnv.CLERK_WEBHOOK_SECRET = "whsec_test";
  mockEnv.SLACK_SIGNING_SECRET = "slack-signing-secret";
  mockSvixVerify.mockImplementation(() => {
    throw new Error("unverified");
  });
  vi.mocked(verifyWebhookSignature).mockReturnValue(false);
}

describe("withRequestCompleted is the sole terminal flush owner", () => {
  beforeEach(armConfiguredReceivers);

  it("schedules one flush for a GitHub delivery", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ "x-hub-signature-256": "sha256=deadbeef" })
    );

    const response = await githubPost(makeRequest("github", "{}"));

    expect(response.status).toBe(UNAUTHORIZED);
    expect(mockLogFlush).toHaveBeenCalledTimes(1);
  });

  it("schedules one flush for a Clerk delivery", async () => {
    mockHeaders.mockResolvedValue(svixHeaders());

    const response = await authPost(makeRequest("auth", "{}"));

    expect(response.status).toBe(400);
    expect(mockLogFlush).toHaveBeenCalledTimes(1);
  });

  it("schedules one flush for a Slack delivery", async () => {
    const body = "command=%2Funknown";
    mockHeaders.mockResolvedValue(
      new Headers({
        "x-slack-request-timestamp": SLACK_TIMESTAMP,
        "x-slack-signature": slackSignature(body),
      })
    );
    vi.setSystemTime(PINNED_CLOCK_MS);

    const response = await slackPost(makeRequest("slack", body));

    expect(response.status).toBe(200);
    expect(mockLogFlush).toHaveBeenCalledTimes(1);
  });

  it("keeps the over-cap reader's own flush alongside the wrapper's", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ "x-hub-signature-256": "sha256=deadbeef" })
    );

    const response = await githubPost(
      makeRequest("github", padTo(GITHUB_WEBHOOK_MAX_BYTES + 1))
    );

    expect(response.status).toBe(PAYLOAD_TOO_LARGE);
    expect(overCapWarnings()).toHaveLength(1);
    expect(mockLogFlush).toHaveBeenCalledTimes(2);
  });
});

describe("per-provider caps stay above the payloads they must accept", () => {
  it("pins the three values", () => {
    expect(GITHUB_WEBHOOK_MAX_BYTES).toBe(4_718_592);
    expect(CLERK_WEBHOOK_MAX_BYTES).toBe(1_048_576);
    expect(SLACK_WEBHOOK_MAX_BYTES).toBe(262_144);
  });

  it("clears the platform request-body ceiling GitHub deliveries traverse", () => {
    expect(GITHUB_WEBHOOK_MAX_BYTES).toBeGreaterThanOrEqual(4_500_000);
  });

  it("clears the worst GitHub push payload measured from this repo", () => {
    expect(GITHUB_WEBHOOK_MAX_BYTES).toBeGreaterThan(272_695);
  });

  it("clears Svix's documented message-payload ceiling for Clerk", () => {
    expect(CLERK_WEBHOOK_MAX_BYTES).toBeGreaterThanOrEqual(1_048_576);
  });

  it("clears Slack's 4,000-character message limit, percent-encoded", () => {
    expect(SLACK_WEBHOOK_MAX_BYTES).toBeGreaterThan(48_000);
  });
});

describe("slack signature verification", () => {
  it("rejects a signature computed over a re-serialized body", () => {
    const raw = '{"a":1,  "b":2}';
    const reserialized = JSON.stringify(JSON.parse(raw));
    const signature = createHmac("sha256", "secret")
      .update(`v0:${SLACK_TIMESTAMP}:${reserialized}`)
      .digest("hex");
    vi.setSystemTime(Number(SLACK_TIMESTAMP) * 1000);

    expect(
      slackVerifyWebhookSignature(
        raw,
        SLACK_TIMESTAMP,
        `v0=${signature}`,
        "secret"
      )
    ).toBe(false);
  });
});

describe("the suite leaves the worker as it found it", () => {
  it("hands back the GitHub env it faked, unset keys deleted", () => {
    expect(readGitHubEnv()).toEqual(GITHUB_ENV_BEFORE_SUITE);
  });

  it("leaves the real clock running after the pinned-clock arms", () => {
    expect(Date.now()).not.toBe(PINNED_CLOCK_MS);
  });

  it("deletes a key it found unset instead of storing the string 'undefined'", () => {
    Reflect.deleteProperty(process.env, "GITHUB_APP_ID");
    const unsetSnapshot = readGitHubEnv();
    process.env.GITHUB_APP_ID = "app-id";

    restoreGitHubEnv(unsetSnapshot);

    expect("GITHUB_APP_ID" in process.env).toBe(false);
  });
});
