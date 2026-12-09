import { describe, expect, it } from "vitest";
import { collectCodexUsageIdentities, parseCodexRollout } from "./parse-codex";

const CODEX_SESSION_NAME_RE = /^Codex Session /;
const GPT4O_IDENTITY_RE = /^gpt-4o:/;

function sessionMetaTs(
  fields: Record<string, unknown> = {},
  ts = "2026-08-01T10:00:00.000Z"
): string {
  return JSON.stringify({
    type: "session_meta",
    timestamp: ts,
    payload: fields,
  });
}

function turnCtx(model: string, ts = "2026-08-01T10:00:01.000Z"): string {
  return JSON.stringify({
    type: "turn_context",
    timestamp: ts,
    payload: { model },
  });
}

function tokenCountLine(
  ts: string,
  input: number,
  output: number,
  cached = 0
): string {
  return JSON.stringify({
    type: "event_msg",
    timestamp: ts,
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
        },
      },
    },
  });
}

function tokenCountNoTs(input: number, output: number, cached = 0): string {
  return JSON.stringify({
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: input,
          cached_input_tokens: cached,
          output_tokens: output,
        },
      },
    },
  });
}

describe("parseCodexRollout — classify returns null (Branch 256[0])", () => {
  it("skips a JSON null line (classify returns null for non-object)", async () => {
    const lines = [
      "null",
      sessionMetaTs({ cwd: "/work" }),
      turnCtx("gpt-5"),
      tokenCountLine("2026-08-01T10:00:05.000Z", 30, 10),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "null-line" });
    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(1);
  });

  it("skips a JSON number line (classify returns null for non-object)", async () => {
    const lines = [
      "42",
      sessionMetaTs({ cwd: "/work" }),
      tokenCountLine("2026-08-01T10:00:05.000Z", 15, 5),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "num-line" });
    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(1);
  });
});

describe("handleTokenCountEvent — second untimestamped token merges into d (Branches 142-145)", () => {
  it("accumulates two consecutive untimestamped deltas: second fires d-non-null branches", async () => {
    const lines = [
      tokenCountNoTs(10, 5),
      tokenCountNoTs(20, 8),
      sessionMetaTs({ cwd: "/work" }),
      turnCtx("gpt-5"),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "double-deferred",
    });
    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(2);
    expect(session?.tokenSeries).toHaveLength(1);
    const entry = session?.tokenSeries[0];
    expect(entry?.input).toBe(20);
    expect(entry?.output).toBe(8);
  });
});

describe("parseCodexRollout — deferred token delta flushed at finalize", () => {
  it("flushes an untimestamped token delta with session model (Branches 261[0], 263[0], 264[0], 265[1])", async () => {
    const lines = [
      tokenCountNoTs(40, 15),
      sessionMetaTs({ cwd: "/work" }),
      turnCtx("gpt-5"),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "deferred-with-model",
    });
    expect(session).not.toBeNull();
    expect(session?.tokenSeries).toHaveLength(1);
    const entry = session?.tokenSeries[0];
    expect(entry?.model).toBe("gpt-5");
    expect((entry as Record<string, unknown>)?.inferred).toBeUndefined();
    expect(session?.tokensByModel["gpt-5"]?.input).toBe(40);
    expect(session?.tokensByModel["gpt-5"]?.output).toBe(15);
  });

  it("flushes deferred token delta with FALLBACK model (Branches 261[0], 263[0], 264[1], 265[0])", async () => {
    const lines = [tokenCountNoTs(25, 8), sessionMetaTs({ cwd: "/work" })];
    const session = await parseCodexRollout(lines, {
      sessionId: "deferred-no-model",
    });
    expect(session).not.toBeNull();
    expect(session?.tokenSeries).toHaveLength(1);
    const entry = session?.tokenSeries[0];
    expect(entry?.model).toBe("gpt-5-codex");
    expect((entry as Record<string, unknown>)?.inferred).toBe(true);
  });

  it("does NOT flush deferred delta when all tokens have timestamps (Branch 261[1] false path)", async () => {
    const lines = [
      sessionMetaTs({ cwd: "/work" }),
      turnCtx("gpt-5"),
      tokenCountLine("2026-08-01T10:00:05.000Z", 30, 10),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "no-deferred",
    });
    expect(session?.tokenSeries).toHaveLength(1);
    expect(session?.tokensByModel["gpt-5"]?.input).toBe(30);
  });
});

describe("parseCodexRollout — burst session is filtered (Branch 260[0])", () => {
  it("returns null for a session with many records within burst window", async () => {
    const ts1 = "2026-08-01T10:00:00.000Z";
    const ts2 = "2026-08-01T10:00:01.000Z";
    const ts3 = "2026-08-01T10:00:02.000Z";
    const burstLines: string[] = [sessionMetaTs({ cwd: "/work" }, ts1)];
    for (let i = 0; i < 10; i++) {
      burstLines.push(
        JSON.stringify({
          type: "response_item",
          timestamp: ts2,
          payload: { type: "message", role: "user", content: `prompt ${i}` },
        }),
        JSON.stringify({
          type: "response_item",
          timestamp: ts2,
          payload: { type: "message", role: "assistant", content: "reply" },
        })
      );
    }
    burstLines.push(tokenCountLine(ts3, 100, 30));
    const session = await parseCodexRollout(burstLines, {
      sessionId: "burst-sess",
    });
    expect(session).toBeNull();
  });
});

describe("buildTokensByModel — codex-auto-review model remapping (Branches 240-243)", () => {
  it("remaps codex-auto-review tokens to session model when one exists (Branch 240[0])", async () => {
    const lines = [
      sessionMetaTs({ cwd: "/work" }),
      turnCtx("gpt-5"),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          model: "codex-auto-review",
          info: {
            total_token_usage: {
              input_tokens: 100,
              cached_input_tokens: 0,
              output_tokens: 30,
            },
          },
        },
      }),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "auto-review-remap",
    });
    expect(session).not.toBeNull();
    expect(session?.tokensByModel["codex-auto-review"]).toBeUndefined();
    expect(session?.tokensByModel["gpt-5"]).toBeDefined();
    expect(session?.tokensByModel["gpt-5"]?.input).toBe(100);
  });

  it("remaps codex-auto-review to CODEX_FALLBACK_MODEL when no session model (Branch 241[1])", async () => {
    const lines = [
      sessionMetaTs({ cwd: "/work" }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          model: "codex-auto-review",
          info: {
            total_token_usage: {
              input_tokens: 50,
              cached_input_tokens: 0,
              output_tokens: 15,
            },
          },
        },
      }),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "auto-review-no-model",
    });
    expect(session?.tokensByModel["codex-auto-review"]).toBeUndefined();
    const fallback = session?.tokensByModel["gpt-5-codex"];
    expect(fallback).toBeDefined();
    expect(fallback?.inferred).toBe(true);
    expect(fallback?.input).toBe(50);
  });
});

describe("parseCodexRollout — projectName fallback when cwd is absent (Branch 266[1])", () => {
  it("names the session 'Codex Session <prefix>' when cwd was never captured", async () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-08-01T10:00:00.000Z",
        payload: {},
      }),
      turnCtx("gpt-5"),
      tokenCountLine("2026-08-01T10:00:03.000Z", 10, 5),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "no-cwd-sess",
    });
    expect(session).not.toBeNull();
    expect(session?.name).toMatch(CODEX_SESSION_NAME_RE);
    expect(session?.cwd).toBeNull();
  });
});

describe("collectCodexUsageIdentities — edge cases", () => {
  it("skips blank lines without crashing (Branch 276[0])", async () => {
    const lines = [
      "",
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5" },
      }),
      "   ",
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 30,
              cached_input_tokens: 0,
              output_tokens: 10,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("skips malformed JSON lines gracefully (Branch 277[0])", async () => {
    const lines = [
      "NOT VALID JSON",
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 30,
              cached_input_tokens: 0,
              output_tokens: 10,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("does NOT include codex-auto-review in identity model (Branch 279[1])", async () => {
    const withAutoReview = [
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "codex-auto-review" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 30,
              cached_input_tokens: 0,
              output_tokens: 10,
            },
          },
        },
      }),
    ];
    const withRealModel = [
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 30,
              cached_input_tokens: 0,
              output_tokens: 10,
            },
          },
        },
      }),
    ];
    const autoIds = await collectCodexUsageIdentities(withAutoReview);
    const realIds = await collectCodexUsageIdentities(withRealModel);
    expect(autoIds.size).toBe(1);
    expect(realIds.size).toBe(1);
    const [autoId] = autoIds;
    const [realId] = realIds;
    expect(autoId).not.toBe(realId);
  });

  it("skips token_count events with no extractable totals (Branch 283[0])", async () => {
    const lines = [
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: { type: "token_count", info: { no_totals_here: true } },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(0);
  });

  it("reads totals from token_count_info fallback (Branch 284[1,2])", async () => {
    const lines = [
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          token_count_info: {
            total_token_usage: {
              input_tokens: 40,
              cached_input_tokens: 0,
              output_tokens: 15,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("reads model from payload.model when no turn_context set it", async () => {
    const lines = [
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          model: "gpt-4o",
          info: {
            total_token_usage: {
              input_tokens: 20,
              cached_input_tokens: 0,
              output_tokens: 8,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
    const [id] = ids;
    expect(id).toMatch(GPT4O_IDENTITY_RE);
  });

  it("handles auto-classified (unknown-wrapper) token_count records", async () => {
    const lines = [
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5" },
      }),
      JSON.stringify({
        type: "future_envelope",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 50,
              cached_input_tokens: 0,
              output_tokens: 20,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("skips a JSON null line (classify returns null for non-object)", async () => {
    const lines = [
      "null",
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 10,
              cached_input_tokens: 0,
              output_tokens: 5,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("handles an InvalidTokenCountError by skipping that identity (Branch 286[0])", async () => {
    const lines = [
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 100.5,
              cached_input_tokens: 0,
              output_tokens: 30,
            },
          },
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:04.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 200,
              cached_input_tokens: 0,
              output_tokens: 60,
            },
          },
        },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(1);
  });

  it("skips event records with no payload type (no token_count)", async () => {
    const lines = [
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: { no_type: "here" },
      }),
    ];
    const ids = await collectCodexUsageIdentities(lines);
    expect(ids.size).toBe(0);
  });
});

describe("isBurstSession — no firstTimestamp path", () => {
  it("returns null (early exit) when session has no timestamps at all", async () => {
    const lines = [
      JSON.stringify({ type: "session_meta", payload: { cwd: "/work" } }),
      JSON.stringify({
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 10,
              cached_input_tokens: 0,
              output_tokens: 5,
            },
          },
        },
      }),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "no-timestamps",
    });
    expect(session).toBeNull();
  });
});
