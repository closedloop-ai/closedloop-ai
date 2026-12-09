import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@repo/observability/log", () => ({
  log: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    flush: vi.fn().mockResolvedValue(undefined),
  },
}));

vi.mock("@/env", () => ({
  env: {
    get SLACK_BOT_TOKEN() {
      return process.env.SLACK_BOT_TOKEN;
    },
  },
}));

import { makeCounters } from "@repo/database/scripts/cleanup-preview-schemas-lib";
import {
  buildAlertText,
  buildCorrelationId,
  notifySlack,
  postToSlack,
  postToSlackChannel,
} from "@/lib/slack-notifier";

const CORRELATION_ID_REGEX = /^ts=\d{4}-\d{2}-\d{2}T/;

function makeJsonFetch(body: unknown, status = 200): typeof fetch {
  return vi.fn().mockResolvedValue({
    ok: status >= 200 && status < 300,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response);
}

function makeThrowingFetch(message: string): typeof fetch {
  return vi.fn().mockRejectedValue(new Error(message));
}

const TEST_TOKEN = "xoxb-test-token";
const TEST_TEXT = "Test alert message";

describe("postToSlack", () => {
  it("(a) returns { ok: true } when fetch succeeds with ok response", async () => {
    const mockFetch = makeJsonFetch({
      ok: true,
      ts: "12345.67890",
      channel: "C0ABC",
    });

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(true);
    expect(mockFetch).toHaveBeenCalledOnce();
    expect(mockFetch).toHaveBeenCalledWith(
      "https://slack.com/api/chat.postMessage",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: `Bearer ${TEST_TOKEN}`,
        }),
        body: expect.stringContaining(TEST_TEXT),
      })
    );
  });

  it("(b) returns { ok: false, error: 'channel_not_found' } when Slack returns an error — does not throw", async () => {
    const mockFetch = makeJsonFetch({ ok: false, error: "channel_not_found" });

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("channel_not_found");
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("(c) returns { ok: false } when fetch throws a network error — does not throw", async () => {
    const mockFetch = makeThrowingFetch("Failed to connect");

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(false);
    expect(result.error).toBe("Failed to connect");
    expect(mockFetch).toHaveBeenCalledOnce();
  });

  it("(d) flags HTTP 5xx as retryable without consulting the (non-JSON) body", async () => {
    const json = vi.fn();
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers(),
      json,
    } as unknown as Response);

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(false);
    expect(result.retryable).toBe(true);
    expect(result.error).toBe("http_503");
    expect(json).not.toHaveBeenCalled();
  });

  it("(e) flags HTTP 429 as retryable", async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 429,
      headers: new Headers(),
      json: vi.fn(),
    } as unknown as Response);

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.retryable).toBe(true);
    expect(result.error).toBe("http_429");
  });

  it("(f) flags an app-level 'ratelimited' error as a retryable failure", async () => {
    const mockFetch = makeJsonFetch({ ok: false, error: "ratelimited" });

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(false);
    expect(result.retryable).toBe(true);
  });

  it("(g) does not flag a non-transient API error as retryable", async () => {
    const mockFetch = makeJsonFetch({ ok: false, error: "channel_not_found" });

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.retryable).toBe(false);
  });

  it("(h) flags a transient app-level error (HTTP 200 'service_unavailable') as retryable", async () => {
    const mockFetch = makeJsonFetch({
      ok: false,
      error: "service_unavailable",
    });

    const result = await postToSlack(TEST_TOKEN, TEST_TEXT, mockFetch);

    expect(result.ok).toBe(false);
    expect(result.retryable).toBe(true);
  });
});

describe("postToSlackChannel", () => {
  it("posts to the explicit channel rather than the ops-channel constant", async () => {
    const mockFetch = makeJsonFetch({ ok: true, ts: "1.2", channel: "C0ORG" });

    const result = await postToSlackChannel(
      TEST_TOKEN,
      "C0ORG",
      TEST_TEXT,
      mockFetch
    );

    expect(result.ok).toBe(true);
    const [, init] = (mockFetch as ReturnType<typeof vi.fn>).mock.calls[0];
    expect(JSON.parse(init.body as string)).toEqual({
      channel: "C0ORG",
      text: TEST_TEXT,
    });
  });

  it("never throws on a network failure — resolves with an error result", async () => {
    const mockFetch = makeThrowingFetch("boom");

    const result = await postToSlackChannel(
      TEST_TOKEN,
      "C0ORG",
      TEST_TEXT,
      mockFetch
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe("boom");
  });
});

describe("notifySlack", () => {
  const baseOpts = {
    route: "cleanup-preview-schemas:daily",
    message: "Something went wrong",
    correlationId: "ts=2026-01-01T00:00:00.000Z",
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    delete process.env.SLACK_BOT_TOKEN;
    vi.useRealTimers();
  });

  it("(d) returns early without calling fetch when SLACK_BOT_TOKEN is absent", async () => {
    delete process.env.SLACK_BOT_TOKEN;

    const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ ok: true }),
    } as unknown as Response);

    await notifySlack(baseOpts);

    expect(globalFetchSpy).not.toHaveBeenCalled();

    globalFetchSpy.mockRestore();
  });

  it("calls fetch exactly once on a successful post", async () => {
    process.env.SLACK_BOT_TOKEN = TEST_TOKEN;

    const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: vi
        .fn()
        .mockResolvedValue({ ok: true, ts: "111.222", channel: "C0EXAMPLE00" }),
    } as unknown as Response);

    await notifySlack(baseOpts);

    expect(globalFetchSpy).toHaveBeenCalledOnce();

    globalFetchSpy.mockRestore();
  });

  it("does not throw when Slack returns a non-retryable API error", async () => {
    process.env.SLACK_BOT_TOKEN = TEST_TOKEN;

    const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: vi
        .fn()
        .mockResolvedValue({ ok: false, error: "channel_not_found" }),
    } as unknown as Response);

    await expect(notifySlack(baseOpts)).resolves.toBeUndefined();
    expect(globalFetchSpy).toHaveBeenCalledOnce();

    globalFetchSpy.mockRestore();
  });

  it("does not throw when fetch throws a network error", async () => {
    process.env.SLACK_BOT_TOKEN = TEST_TOKEN;

    const globalFetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("ECONNREFUSED"));

    await expect(notifySlack(baseOpts)).resolves.toBeUndefined();

    globalFetchSpy.mockRestore();
  });

  it("retries once on a retryable Slack error and does not throw", async () => {
    process.env.SLACK_BOT_TOKEN = TEST_TOKEN;
    vi.useFakeTimers();

    const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
      ok: true,
      json: vi.fn().mockResolvedValue({ ok: false, error: "ratelimited" }),
    } as unknown as Response);

    const promise = notifySlack(baseOpts);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeUndefined();

    expect(globalFetchSpy).toHaveBeenCalledTimes(2);

    vi.useRealTimers();
    globalFetchSpy.mockRestore();
  });

  it("retries once on an HTTP 5xx, then succeeds on the second attempt", async () => {
    process.env.SLACK_BOT_TOKEN = TEST_TOKEN;
    vi.useFakeTimers();

    const globalFetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce({
        ok: false,
        status: 502,
        headers: new Headers(),
        json: vi.fn(),
      } as unknown as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ ok: true, ts: "111.222" }),
      } as unknown as Response);

    const promise = notifySlack(baseOpts);
    await vi.runAllTimersAsync();
    await expect(promise).resolves.toBeUndefined();

    expect(globalFetchSpy).toHaveBeenCalledTimes(2);

    vi.useRealTimers();
    globalFetchSpy.mockRestore();
  });
});

describe("buildAlertText", () => {
  it("includes route, message, and correlationId in output", () => {
    const text = buildAlertText({
      route: "test-route",
      message: "something broke",
      correlationId: "ts=2026-01-01T00:00:00.000Z",
    });

    expect(text).toContain("test-route");
    expect(text).toContain("something broke");
    expect(text).toContain("ts=2026-01-01T00:00:00.000Z");
  });

  it("derives the headline from the route when no title is supplied", () => {
    const text = buildAlertText({
      route: "cleanup-preview-schemas:daily",
      message: "something broke",
      correlationId: "sha=abc12345",
    });

    expect(text).toContain("*Cleanup preview schemas failure*");
  });

  it("uses the caller's title so an alert cannot mislabel its own route", () => {
    const text = buildAlertText({
      route: "sample-session-ingestion-health",
      title: "Session ingestion health check failure",
      message: "something broke",
      correlationId: "sha=abc12345",
    });

    expect(text).toContain("*Session ingestion health check failure*");
    expect(text).not.toContain("Preview schema cleanup failure");
  });

  it("includes error category lines when counters have errored > 0", () => {
    const text = buildAlertText({
      route: "cleanup",
      message: "errors found",
      correlationId: "sha=abc12345",
      counters: {
        ...makeCounters(),
        "ttl-expired": { kept: 0, dropped: 0, errored: 3 },
      },
    });

    expect(text).toContain("errored=3 in ttl-expired");
  });

  it("omits error lines when all counters are zero", () => {
    const text = buildAlertText({
      route: "cleanup",
      message: "no errors",
      correlationId: "sha=abc12345",
      counters: {
        ...makeCounters(),
        "ttl-expired": { kept: 5, dropped: 5, errored: 0 },
      },
    });

    expect(text).not.toContain("*Errors:*");
  });

  it("includes orphan-branch in error lines when orphan-branch has errored > 0", () => {
    const text = buildAlertText({
      route: "cleanup",
      message: "orphan-branch errors found",
      correlationId: "sha=abc12345",
      counters: {
        ...makeCounters(),
        "orphan-branch": { kept: 0, dropped: 0, errored: 2 },
      },
    });

    expect(text).toContain("orphan-branch");
    expect(text).toContain("errored=2 in orphan-branch");
  });

  it("includes all errored category names when multiple categories have errored > 0", () => {
    const text = buildAlertText({
      route: "cleanup",
      message: "multiple category errors",
      correlationId: "sha=abc12345",
      counters: {
        ...makeCounters(),
        "ttl-expired": { kept: 0, dropped: 0, errored: 4 },
        "orphan-branch": { kept: 0, dropped: 0, errored: 5 },
      },
    });

    expect(text).toContain("errored=4 in ttl-expired");
    expect(text).toContain("errored=5 in orphan-branch");
  });
});

describe("buildCorrelationId", () => {
  afterEach(() => {
    delete process.env.VERCEL_DEPLOYMENT_ID;
    delete process.env.VERCEL_GIT_COMMIT_SHA;
  });

  it("uses deployment ID when VERCEL_DEPLOYMENT_ID is set", () => {
    process.env.VERCEL_DEPLOYMENT_ID = "dpl-abc123";
    delete process.env.VERCEL_GIT_COMMIT_SHA;

    const id = buildCorrelationId();
    expect(id).toBe("deployment=dpl-abc123");
  });

  it("includes sha when both VERCEL_DEPLOYMENT_ID and VERCEL_GIT_COMMIT_SHA are set", () => {
    process.env.VERCEL_DEPLOYMENT_ID = "dpl-abc123";
    process.env.VERCEL_GIT_COMMIT_SHA = "abcdef1234567890";

    const id = buildCorrelationId();
    expect(id).toBe("deployment=dpl-abc123 sha=abcdef12");
  });

  it("uses sha prefix when only VERCEL_GIT_COMMIT_SHA is set", () => {
    delete process.env.VERCEL_DEPLOYMENT_ID;
    process.env.VERCEL_GIT_COMMIT_SHA = "abcdef1234567890";

    const id = buildCorrelationId();
    expect(id).toBe("sha=abcdef12");
  });

  it("falls back to ts= prefix when no Vercel env vars are set", () => {
    delete process.env.VERCEL_DEPLOYMENT_ID;
    delete process.env.VERCEL_GIT_COMMIT_SHA;

    const id = buildCorrelationId();
    expect(id).toMatch(CORRELATION_ID_REGEX);
  });
});

const CALL_SITE_HEADLINES: ReadonlyArray<readonly [string, string]> = [
  ["backfill-orphan-transcripts:daily", "Backfill orphan transcripts failure"],
  ["cleanup-expired-sessions:daily", "Cleanup expired sessions failure"],
  ["cleanup-phantom-sessions:daily", "Cleanup phantom sessions failure"],
  ["reconcile-attachments:daily", "Reconcile attachments failure"],
  ["reconcile-stale-sessions:hourly", "Reconcile stale sessions failure"],
  ["cleanup-preview-schemas:daily", "Cleanup preview schemas failure"],
  ["cleanup-preview-schemas:pr-close", "Cleanup preview schemas failure"],
  [
    "sweep-orphaned-chunk-markers:daily",
    "Sweep orphaned chunk markers failure",
  ],
];

const EXPLICIT_TITLE_CALL_SITES: ReadonlyArray<readonly [string, string]> = [
  ["reconcile-attachment-rows:daily", "Attachment row reconcile failure"],
  ["sample-session-ingestion-health", "Session ingestion health check failure"],
];

const RETIRED_DEFAULT_TITLE = "Preview schema cleanup failure";

describe("notifySlack headlines (ISS-5869)", () => {
  afterEach(() => {
    delete process.env.SLACK_BOT_TOKEN;
  });

  it.each(CALL_SITE_HEADLINES)(
    "route %s posts under the headline %s",
    async (route, expectedHeadline) => {
      process.env.SLACK_BOT_TOKEN = TEST_TOKEN;
      const globalFetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue({
        ok: true,
        status: 200,
        json: vi.fn().mockResolvedValue({ ok: true }),
      } as unknown as Response);

      await notifySlack({
        route,
        message: "sweep failed",
        correlationId: "ts=2026-01-01T00:00:00.000Z",
      });

      const body = JSON.parse(
        String(globalFetchSpy.mock.calls[0]?.[1]?.body)
      ) as { text: string };
      expect(body.text.split("\n")[0]).toBe(
        `*${expectedHeadline}* — route: \`${route}\``
      );
      expect(body.text).not.toContain(RETIRED_DEFAULT_TITLE);

      globalFetchSpy.mockRestore();
    }
  );

  it.each(EXPLICIT_TITLE_CALL_SITES)(
    "route %s keeps its own headline %s",
    (route, title) => {
      const text = buildAlertText({
        route,
        message: "sweep failed",
        correlationId: "ts=2026-01-01T00:00:00.000Z",
        title,
      });

      expect(text.split("\n")[0]).toBe(`*${title}* — route: \`${route}\``);
      expect(text).not.toContain(RETIRED_DEFAULT_TITLE);
    }
  );

  it("a route that names no job gets a neutral headline, never another job's", () => {
    for (const route of ["", ":daily", "-", "   "]) {
      expect(
        buildAlertText({
          route,
          message: "sweep failed",
          correlationId: "ts=2026-01-01T00:00:00.000Z",
        }).split("\n")[0]
      ).toBe(`*Scheduled job failure* — route: \`${route}\``);
    }
  });
});
