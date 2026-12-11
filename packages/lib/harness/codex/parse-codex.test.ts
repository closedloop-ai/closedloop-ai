import { describe, expect, it } from "vitest";
import { CODEX_PROTOCOL_SUPPORT } from "./codex-protocol-inventory";
import { collectCodexUsageIdentities, parseCodexRollout } from "./parse-codex";

const LINES = [
  JSON.stringify({
    type: "session_meta",
    timestamp: "2026-07-09T12:00:00.000Z",
    payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
  }),
  JSON.stringify({
    type: "turn_context",
    timestamp: "2026-07-09T12:00:00.500Z",
    payload: { model: "gpt-5-codex" },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-07-09T12:00:01.000Z",
    payload: {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "hello" }],
    },
  }),
  JSON.stringify({
    type: "response_item",
    timestamp: "2026-07-09T12:00:02.000Z",
    payload: {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "hi" }],
    },
  }),
  JSON.stringify({
    type: "event_msg",
    timestamp: "2026-07-09T12:00:03.000Z",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: 100,
          cached_input_tokens: 20,
          output_tokens: 30,
          reasoning_output_tokens: 5,
        },
      },
    },
  }),
];

describe("parseCodexRollout", () => {
  it("parses a minimal rollout and derives fresh-shape token totals", async () => {
    const session = await parseCodexRollout(LINES, { sessionId: "codex-sess" });

    expect(session).not.toBeNull();
    expect(session?.sessionId).toBe("codex-sess");
    expect(session?.entrypoint).toBe("codex");
    expect(session?.model).toBe("gpt-5-codex");
    expect(session?.userMessages).toBe(1);
    expect(session?.assistantMessages).toBe(1);
    expect(session?.tokensByModel["gpt-5-codex"]).toMatchObject({
      input: 80,
      output: 30,
      cacheRead: 20,
      cacheWrite: 0,
    });
    expect(session?.fileModifiedAt).toBeNull();
  });

  it("records the supported Codex protocol pin in parser output (FEA-3715)", async () => {
    const session = await parseCodexRollout(LINES, { sessionId: "codex-sess" });
    expect(session?.codexProtocolSupport).toEqual(CODEX_PROTOCOL_SUPPORT);
    expect(session?.codexProtocolSupport?.pinnedCommit).toBe(
      "963cda85aa2a4cfb85e52d771d22d9f3069951fa"
    );
  });

  it("tolerates a token_count event with an invalid counter without aborting the parse", async () => {
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.500Z",
        payload: { model: "gpt-5.5" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-07-09T12:00:01.000Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "hello" }],
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:00:02.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 100.5,
              cached_input_tokens: 20,
              output_tokens: 30,
              reasoning_output_tokens: 5,
            },
          },
        },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-07-09T12:00:03.000Z",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "hi" }],
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:00:04.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 200,
              cached_input_tokens: 40,
              output_tokens: 60,
              reasoning_output_tokens: 10,
            },
          },
        },
      }),
    ];

    const session = await parseCodexRollout(lines, { sessionId: "codex-bad" });

    expect(session).not.toBeNull();
    expect(session?.userMessages).toBe(1);
    expect(session?.assistantMessages).toBe(1);
    expect(session?.model).toBe("gpt-5.5");
    expect(session?.tokensByModel["gpt-5.5"]).toMatchObject({
      input: 160,
      output: 60,
      cacheRead: 40,
    });
  });

  it("collects identities past an invalid-counter snapshot so a forked child still folds", async () => {
    const parentLines = [
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { model: "gpt-5.5" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:00:01.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 100.5,
              cached_input_tokens: 20,
              output_tokens: 30,
              reasoning_output_tokens: 5,
            },
          },
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:00:02.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 200,
              cached_input_tokens: 40,
              output_tokens: 60,
              reasoning_output_tokens: 10,
            },
          },
        },
      }),
    ];

    const identities = await collectCodexUsageIdentities(parentLines);
    expect(identities.size).toBe(1);

    const childLines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:05:00.000Z",
        payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:05:00.500Z",
        payload: { model: "gpt-5.5" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-07-09T12:05:01.000Z",
        payload: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "resumed" }],
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:05:02.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 200,
              cached_input_tokens: 40,
              output_tokens: 60,
              reasoning_output_tokens: 10,
            },
          },
        },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:05:03.000Z",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 300,
              cached_input_tokens: 60,
              output_tokens: 90,
              reasoning_output_tokens: 15,
            },
          },
        },
      }),
    ];

    const child = await parseCodexRollout(childLines, {
      sessionId: "codex-child",
      replayedUsageIdentities: identities,
    });

    expect(child).not.toBeNull();
    expect(child?.tokensByModel["gpt-5.5"]).toMatchObject({
      input: 80,
      output: 30,
      cacheRead: 20,
    });
    expect(child?.usageExtras.reasoning_output_tokens).toBe(15);
  });

  it("counts assistantMessages from token_count events, not response_item messages (FEA-3125)", async () => {
    const phantomLines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-07-09T12:00:01.000Z",
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "hi" }],
        },
      }),
    ];
    const session = await parseCodexRollout(phantomLines, {
      sessionId: "phantom",
    });
    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(0);
    expect(session?.messages).toHaveLength(1);
  });

  it("does not count null-info token_count as a billable round-trip (FEA-3125)", async () => {
    const nullInfoLines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj" },
      }),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-07-09T12:00:01.000Z",
        payload: { type: "token_count", info: null },
      }),
    ];
    const session = await parseCodexRollout(nullInfoLines, {
      sessionId: "null-info",
    });
    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(0);
  });

  it("decrements assistantMessages for burst round-trips dropped by rebaseReplayedBurst (FEA-3439)", async () => {
    const burstEvent = (ts: string, input: number, output: number) =>
      JSON.stringify({
        type: "event_msg",
        timestamp: ts,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: input,
              cached_input_tokens: 0,
              output_tokens: output,
              reasoning_output_tokens: 0,
            },
          },
        },
      });
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.050Z",
        payload: { model: "gpt-5.5" },
      }),
      burstEvent("2026-07-09T12:00:00.100Z", 100, 10),
      burstEvent("2026-07-09T12:00:00.200Z", 200, 20),
      burstEvent("2026-07-09T12:00:00.300Z", 300, 30),
      burstEvent("2026-07-09T12:00:05.000Z", 400, 40),
    ];

    const session = await parseCodexRollout(lines, {
      sessionId: "codex-resumed-burst",
      burstRecordMin: 3,
      burstWindowMs: 1000,
    });

    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(1);
    expect(session?.tokensByModel["gpt-5.5"]).toMatchObject({
      input: 100,
      output: 10,
    });
  });

  it("rebases reasoning_output_tokens to the burst-relative delta so it never exceeds the rebased output (FEA-3682)", async () => {
    const burstEvent = (
      ts: string,
      input: number,
      output: number,
      reasoning: number
    ) =>
      JSON.stringify({
        type: "event_msg",
        timestamp: ts,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: input,
              cached_input_tokens: 0,
              output_tokens: output,
              reasoning_output_tokens: reasoning,
            },
          },
        },
      });
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/home/me/proj" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.050Z",
        payload: { model: "gpt-5.5" },
      }),
      burstEvent("2026-07-09T12:00:00.100Z", 100, 100, 50),
      burstEvent("2026-07-09T12:00:00.200Z", 200, 200, 60),
      burstEvent("2026-07-09T12:00:00.300Z", 300, 300, 70),
      burstEvent("2026-07-09T12:00:05.000Z", 310, 310, 72),
    ];

    const session = await parseCodexRollout(lines, {
      sessionId: "codex-resumed-reasoning",
      burstRecordMin: 3,
      burstWindowMs: 1000,
    });

    expect(session).not.toBeNull();
    const rebasedOutput = session?.tokensByModel["gpt-5.5"]?.output ?? 0;
    expect(rebasedOutput).toBe(10);
    expect(session?.usageExtras.reasoning_output_tokens).toBe(2);
    expect(session?.usageExtras.reasoning_output_tokens).toBeLessThanOrEqual(
      rebasedOutput
    );
  });

  it("decrements assistantMessages by burst EVENTS when a replayed burst has a zero-delta round-trip (FEA-3608)", async () => {
    const burstEvent = (ts: string, input: number, output: number) =>
      JSON.stringify({
        type: "event_msg",
        timestamp: ts,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: input,
              cached_input_tokens: 0,
              output_tokens: output,
              reasoning_output_tokens: 0,
            },
          },
        },
      });
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.050Z",
        payload: { model: "gpt-5.5" },
      }),
      burstEvent("2026-07-09T12:00:00.100Z", 100, 10),
      burstEvent("2026-07-09T12:00:00.200Z", 100, 10),
      burstEvent("2026-07-09T12:00:00.300Z", 300, 30),
      burstEvent("2026-07-09T12:00:05.000Z", 400, 40),
    ];

    const session = await parseCodexRollout(lines, {
      sessionId: "codex-resumed-burst-zero-delta",
      burstRecordMin: 2,
      burstWindowMs: 1000,
    });

    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(1);
    expect(session?.tokensByModel["gpt-5.5"]).toMatchObject({
      input: 100,
      output: 10,
    });
  });

  it("decrements assistantMessages for a FULLY zero-delta replayed burst that pushes no surviving tokenSeries entry (FEA-3681)", async () => {
    const tokenEvent = (ts: string, input: number, output: number) =>
      JSON.stringify({
        type: "event_msg",
        timestamp: ts,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: input,
              cached_input_tokens: 0,
              output_tokens: output,
              reasoning_output_tokens: 0,
            },
          },
        },
      });
    const assistantMessage = (ts: string, text: string) =>
      JSON.stringify({
        type: "response_item",
        timestamp: ts,
        payload: {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text }],
        },
      });
    const lines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.050Z",
        payload: { model: "gpt-5.5" },
      }),
      tokenEvent("2026-07-09T12:00:00.100Z", 0, 0),
      assistantMessage("2026-07-09T12:00:00.120Z", "replayed a"),
      tokenEvent("2026-07-09T12:00:00.200Z", 0, 0),
      assistantMessage("2026-07-09T12:00:00.220Z", "replayed b"),
      tokenEvent("2026-07-09T12:00:00.300Z", 0, 0),
      assistantMessage("2026-07-09T12:00:00.320Z", "replayed c"),
      tokenEvent("2026-07-09T12:00:05.000Z", 100, 10),
    ];

    const session = await parseCodexRollout(lines, {
      sessionId: "codex-resumed-burst-all-zero-delta",
      burstRecordMin: 3,
      burstWindowMs: 1000,
    });

    expect(session).not.toBeNull();
    expect(session?.assistantMessages).toBe(1);
    expect(session?.tokensByModel["gpt-5.5"]).toMatchObject({
      input: 100,
      output: 10,
    });
  });

  it("returns null when the rollout has no usable timestamp", async () => {
    const line = JSON.stringify({
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "no ts" }],
      },
    });
    expect(await parseCodexRollout([line], { sessionId: "s" })).toBeNull();
  });

  it("counts a paired compacted record + context_compacted echo once (FEA-3127)", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-26T14:00:00.000Z"),
        compactedLine("2026-06-26T14:39:15.273Z"),
        contextCompactedLine("2026-06-26T14:39:15.280Z"),
      ],
      { sessionId: "compacted-pair" }
    );
    expect(session?.compactions).toEqual([
      { uuid: null, timestamp: "2026-06-26T14:39:15.273Z" },
    ]);
  });

  it("counts two compaction pairs as two compactions (FEA-3127)", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-05-21T19:00:00.000Z"),
        compactedLine("2026-05-21T19:47:05.907Z"),
        contextCompactedLine("2026-05-21T19:47:05.909Z"),
        compactedLine("2026-05-21T20:03:54.460Z"),
        contextCompactedLine("2026-05-21T20:03:54.464Z"),
      ],
      { sessionId: "compacted-two-pairs" }
    );
    expect(session?.compactions).toEqual([
      { uuid: null, timestamp: "2026-05-21T19:47:05.907Z" },
      { uuid: null, timestamp: "2026-05-21T20:03:54.460Z" },
    ]);
  });

  it("counts an unpaired compacted record without its echo (FEA-3127)", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-26T14:00:00.000Z"),
        compactedLine("2026-06-26T14:39:15.273Z"),
      ],
      { sessionId: "compacted-only" }
    );
    expect(session?.compactions).toEqual([
      { uuid: null, timestamp: "2026-06-26T14:39:15.273Z" },
    ]);
  });

  it("counts an unpaired context_compacted event without a compacted record (FEA-3127)", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-26T14:00:00.000Z"),
        contextCompactedLine("2026-06-26T14:39:15.280Z"),
      ],
      { sessionId: "context-compacted-only" }
    );
    expect(session?.compactions).toEqual([
      { uuid: null, timestamp: "2026-06-26T14:39:15.280Z" },
    ]);
  });

  it("reports no compactions for an uncompacted rollout (FEA-3127)", async () => {
    const session = await parseCodexRollout(LINES, {
      sessionId: "uncompacted",
    });
    expect(session?.compactions).toEqual([]);
  });

  describe("codexLastTokenUsage (FEA-3526)", () => {
    const preludeLines = [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.500Z",
        payload: { model: "gpt-5-codex" },
      }),
    ];

    function tokenCountLine(
      timestamp: string,
      totals: Record<string, number>,
      last: Record<string, number>
    ): string {
      return JSON.stringify({
        type: "event_msg",
        timestamp,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: totals,
            last_token_usage: last,
          },
        },
      });
    }

    it("captures last_token_usage in fresh shape and agrees with the derived delta on the first turn", async () => {
      const lines = [
        ...preludeLines,
        tokenCountLine(
          "2026-07-09T12:00:03.000Z",
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          },
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          }
        ),
      ];

      const session = await parseCodexRollout(lines, { sessionId: "ltu-1" });
      expect(session?.codexLastTokenUsage).toHaveLength(1);
      const snap = session?.codexLastTokenUsage?.[0];
      expect(snap?.lastTokenUsage).toEqual({
        input: 80,
        output: 30,
        cacheRead: 20,
        cacheWrite: 0,
      });
      expect(snap?.derivedDelta).toEqual(snap?.lastTokenUsage);
      expect(snap?.drifted).toBe(false);
      expect(snap?.model).toBe("gpt-5-codex");
      expect(snap?.timestamp).toBe("2026-07-09T12:00:03.000Z");
    });

    it("agrees across two turns where last_token_usage matches the cumulative delta", async () => {
      const lines = [
        ...preludeLines,
        tokenCountLine(
          "2026-07-09T12:00:03.000Z",
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          },
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          }
        ),
        tokenCountLine(
          "2026-07-09T12:00:05.000Z",
          {
            input_tokens: 200,
            cached_input_tokens: 40,
            output_tokens: 60,
            reasoning_output_tokens: 10,
          },
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          }
        ),
      ];

      const session = await parseCodexRollout(lines, { sessionId: "ltu-2" });
      expect(session?.codexLastTokenUsage).toHaveLength(2);
      const second = session?.codexLastTokenUsage?.[1];
      expect(second?.lastTokenUsage).toEqual({
        input: 80,
        output: 30,
        cacheRead: 20,
        cacheWrite: 0,
      });
      expect(second?.derivedDelta).toEqual(second?.lastTokenUsage);
      expect(second?.drifted).toBe(false);
    });

    it("flags drift when last_token_usage disagrees with the derived cumulative delta", async () => {
      const lines = [
        ...preludeLines,
        tokenCountLine(
          "2026-07-09T12:00:03.000Z",
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          },
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          }
        ),
        tokenCountLine(
          "2026-07-09T12:00:05.000Z",
          {
            input_tokens: 200,
            cached_input_tokens: 40,
            output_tokens: 60,
            reasoning_output_tokens: 10,
          },
          {
            input_tokens: 900,
            cached_input_tokens: 100,
            output_tokens: 300,
            reasoning_output_tokens: 50,
          }
        ),
      ];

      const session = await parseCodexRollout(lines, {
        sessionId: "ltu-drift",
      });
      const second = session?.codexLastTokenUsage?.[1];
      expect(second?.lastTokenUsage).toEqual({
        input: 800,
        output: 300,
        cacheRead: 100,
        cacheWrite: 0,
      });
      expect(second?.derivedDelta).toEqual({
        input: 80,
        output: 30,
        cacheRead: 20,
        cacheWrite: 0,
      });
      expect(second?.drifted).toBe(true);
    });

    it("drops a malformed last_token_usage snapshot but keeps cumulative token math", async () => {
      const lines = [
        ...preludeLines,
        tokenCountLine(
          "2026-07-09T12:00:03.000Z",
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          },
          {
            input_tokens: 100.5,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          }
        ),
      ];

      const session = await parseCodexRollout(lines, { sessionId: "ltu-bad" });
      expect(session?.codexLastTokenUsage).toBeUndefined();
      expect(session?.tokensByModel["gpt-5-codex"]).toMatchObject({
        input: 80,
        output: 30,
        cacheRead: 20,
      });
    });

    it("omits codexLastTokenUsage when token_count events carry no last_token_usage", async () => {
      const session = await parseCodexRollout(LINES, {
        sessionId: "ltu-absent",
      });
      expect(session?.codexLastTokenUsage).toBeUndefined();
      expect(session?.tokensByModel["gpt-5-codex"]).toMatchObject({
        input: 80,
        output: 30,
        cacheRead: 20,
      });
    });

    it("does not let last_token_usage alter the canonical cumulative token totals (conservation)", async () => {
      const cumulative: [string, Record<string, number>][] = [
        [
          "2026-07-09T12:00:03.000Z",
          {
            input_tokens: 100,
            cached_input_tokens: 20,
            output_tokens: 30,
            reasoning_output_tokens: 5,
          },
        ],
        [
          "2026-07-09T12:00:05.000Z",
          {
            input_tokens: 260,
            cached_input_tokens: 44,
            output_tokens: 90,
            reasoning_output_tokens: 12,
          },
        ],
      ];
      const withoutLast = [
        ...preludeLines,
        ...cumulative.map(([ts, totals]) =>
          JSON.stringify({
            type: "event_msg",
            timestamp: ts,
            payload: {
              type: "token_count",
              info: { total_token_usage: totals },
            },
          })
        ),
      ];
      const withLast = [
        ...preludeLines,
        ...cumulative.map(([ts, totals]) =>
          tokenCountLine(ts, totals, {
            input_tokens: 9999,
            cached_input_tokens: 1,
            output_tokens: 8888,
            reasoning_output_tokens: 7,
          })
        ),
      ];

      const a = await parseCodexRollout(withoutLast, { sessionId: "cons-a" });
      const b = await parseCodexRollout(withLast, { sessionId: "cons-b" });
      expect(b?.tokensByModel).toEqual(a?.tokensByModel);
      expect(b?.tokenSeries).toEqual(a?.tokenSeries);
      expect(a?.codexLastTokenUsage).toBeUndefined();
      expect(b?.codexLastTokenUsage).toHaveLength(2);
    });
  });

  describe("FEA-3527 reasoning_output_tokens metadata", () => {
    const tokenCountLine = (
      reasoning: unknown,
      timestamp = "2026-07-09T12:00:03.000Z"
    ): string =>
      JSON.stringify({
        type: "event_msg",
        timestamp,
        payload: {
          type: "token_count",
          info: {
            total_token_usage: {
              input_tokens: 100,
              cached_input_tokens: 20,
              output_tokens: 30,
              ...(reasoning === undefined
                ? {}
                : { reasoning_output_tokens: reasoning }),
            },
          },
        },
      });

    const baseLines = (tokenLine: string): string[] => [
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:00.000Z",
        payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
      }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-07-09T12:00:00.500Z",
        payload: { model: "gpt-5-codex" },
      }),
      tokenLine,
    ];

    it("surfaces a present reasoning_output_tokens as metadata", async () => {
      const session = await parseCodexRollout(baseLines(tokenCountLine(5)), {
        sessionId: "reasoning-present",
      });
      expect(session?.usageExtras.reasoning_output_tokens).toBe(5);
    });

    it("defaults reasoning_output_tokens to 0 when absent", async () => {
      const session = await parseCodexRollout(
        baseLines(tokenCountLine(undefined)),
        { sessionId: "reasoning-absent" }
      );
      expect(session?.usageExtras.reasoning_output_tokens).toBe(0);
    });

    it("drops the whole snapshot on a malformed reasoning_output_tokens without corrupting totals", async () => {
      const session = await parseCodexRollout(baseLines(tokenCountLine(5.5)), {
        sessionId: "reasoning-malformed",
      });
      expect(session).not.toBeNull();
      expect(session?.usageExtras.reasoning_output_tokens).toBe(0);
      expect(session?.tokensByModel).toEqual({});
    });

    it("tracks the max cumulative reasoning across successive snapshots", async () => {
      const session = await parseCodexRollout(
        [
          ...baseLines(tokenCountLine(5, "2026-07-09T12:00:03.000Z")),
          JSON.stringify({
            type: "event_msg",
            timestamp: "2026-07-09T12:00:04.000Z",
            payload: {
              type: "token_count",
              info: {
                total_token_usage: {
                  input_tokens: 200,
                  cached_input_tokens: 40,
                  output_tokens: 60,
                  reasoning_output_tokens: 12,
                },
              },
            },
          }),
        ],
        { sessionId: "reasoning-cumulative" }
      );
      expect(session?.usageExtras.reasoning_output_tokens).toBe(12);
    });

    it("conserves output and grand totals — reasoning is never additive", async () => {
      const withReasoning = await parseCodexRollout(
        baseLines(tokenCountLine(5)),
        { sessionId: "conservation-with" }
      );
      const withoutReasoning = await parseCodexRollout(
        baseLines(tokenCountLine(0)),
        { sessionId: "conservation-without" }
      );

      const tokensWith = withReasoning?.tokensByModel["gpt-5-codex"];
      const tokensWithout = withoutReasoning?.tokensByModel["gpt-5-codex"];

      expect(tokensWith?.output).toBe(30);
      expect(tokensWithout?.output).toBe(30);
      expect(tokensWith).toEqual(tokensWithout);

      const grand = (t?: {
        input: number;
        output: number;
        cacheRead: number;
        cacheWrite: number;
      }) => (t ? t.input + t.output + t.cacheRead + t.cacheWrite : Number.NaN);
      expect(grand(tokensWith)).toBe(grand(tokensWithout));

      expect(withReasoning?.usageExtras.reasoning_output_tokens).toBe(5);
      expect(withoutReasoning?.usageExtras.reasoning_output_tokens).toBe(0);
    });

    it("does not fold replayed-parent reasoning into a forked child's max (no double-count)", async () => {
      const parentLines = [
        JSON.stringify({
          type: "session_meta",
          timestamp: "2026-07-09T12:00:00.000Z",
          payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
        }),
        JSON.stringify({
          type: "turn_context",
          timestamp: "2026-07-09T12:00:00.500Z",
          payload: { model: "gpt-5-codex" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-07-09T12:00:02.000Z",
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 200,
                cached_input_tokens: 40,
                output_tokens: 60,
                reasoning_output_tokens: 20,
              },
            },
          },
        }),
      ];
      const identities = await collectCodexUsageIdentities(parentLines);

      const childLines = [
        JSON.stringify({
          type: "session_meta",
          timestamp: "2026-07-09T12:05:00.000Z",
          payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
        }),
        JSON.stringify({
          type: "turn_context",
          timestamp: "2026-07-09T12:05:00.500Z",
          payload: { model: "gpt-5-codex" },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-07-09T12:05:02.000Z",
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 200,
                cached_input_tokens: 40,
                output_tokens: 60,
                reasoning_output_tokens: 20,
              },
            },
          },
        }),
        JSON.stringify({
          type: "event_msg",
          timestamp: "2026-07-09T12:05:03.000Z",
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: 210,
                cached_input_tokens: 40,
                output_tokens: 66,
                reasoning_output_tokens: 8,
              },
            },
          },
        }),
      ];

      const child = await parseCodexRollout(childLines, {
        sessionId: "codex-child-reasoning",
        replayedUsageIdentities: identities,
      });

      expect(child).not.toBeNull();
      expect(child?.usageExtras.reasoning_output_tokens).toBe(8);
    });
  });

  it("normalizes tool_search_call shapes without associating catalog output (FEA-3153)", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T18:50:00.000Z"),
        JSON.stringify({
          timestamp: "2026-06-08T18:50:58.839Z",
          type: "response_item",
          payload: {
            type: "tool_search_call",
            call_id: "wrapped-call",
            arguments: {
              query: "spawn subagent worker task parallel review",
              limit: 8,
            },
          },
        }),
        JSON.stringify({
          timestamp: "2026-06-08T18:50:58.889Z",
          type: "response_item",
          payload: {
            type: "tool_search_output",
            call_id: "wrapped-call",
            tools: [{ type: "namespace", name: "multi_agent_v1" }],
          },
        }),
        JSON.stringify({
          timestamp: "2026-06-08T18:51:00.000Z",
          type: "tool_search_call",
          call_id: "bare-call",
          arguments: JSON.stringify({ query: "bare record", limit: 4 }),
        }),
        JSON.stringify({
          timestamp: "2026-06-08T18:51:01.000Z",
          type: "future_response_item",
          payload: {
            type: "tool_search_call",
            call_id: "unknown-wrapper-call",
            arguments: { query: "unknown wrapper", limit: 2 },
          },
        }),
      ],
      { sessionId: "tool-search-shapes" }
    );

    expect(session?.toolUses).toEqual([
      {
        name: "tool_search",
        timestamp: "2026-06-08T18:50:58.839Z",
        input: {
          query: "spawn subagent worker task parallel review",
          limit: 8,
        },
      },
      {
        name: "tool_search",
        timestamp: "2026-06-08T18:51:00.000Z",
        input: { query: "bare record", limit: 4 },
      },
      {
        name: "tool_search",
        timestamp: "2026-06-08T18:51:01.000Z",
        input: { query: "unknown wrapper", limit: 2 },
      },
    ]);
  });
});

const NO_RATE_LIMITS = Symbol("no-rate-limits");

function tokenCountLine(
  timestamp: string,
  rateLimits: unknown = NO_RATE_LIMITS
): string {
  const info: Record<string, unknown> = {
    total_token_usage: {
      input_tokens: 100,
      cached_input_tokens: 20,
      output_tokens: 30,
      reasoning_output_tokens: 5,
    },
  };
  if (rateLimits !== NO_RATE_LIMITS) {
    info.rate_limits = rateLimits;
  }
  return JSON.stringify({
    type: "event_msg",
    timestamp,
    payload: { type: "token_count", model: "gpt-5-codex", info },
  });
}

const GOLDEN_RATE_LIMITS = {
  limit_id: "codex",
  limit_name: null,
  primary: { used_percent: 3.0, window_minutes: 300, resets_at: 1_780_960_632 },
  secondary: {
    used_percent: 0.0,
    window_minutes: 10_080,
    resets_at: 1_781_547_432,
  },
  credits: null,
  plan_type: "prolite",
  rate_limit_reached_type: null,
};

describe("parseCodexRollout rate_limits capture (FEA-3524)", () => {
  it("captures a populated rate_limits block, dropping un-modeled extras", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
      ],
      { sessionId: "codex-rl" }
    );
    expect(session?.codexRateLimits).toEqual({
      primary: {
        used_percent: 3.0,
        window_minutes: 300,
        resets_at: 1_780_960_632,
      },
      secondary: {
        used_percent: 0.0,
        window_minutes: 10_080,
        resets_at: 1_781_547_432,
      },
    });
  });

  it("omits the field when rate_limits is null on every event", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", null),
      ],
      { sessionId: "codex-rl-null" }
    );
    expect(session).not.toBeNull();
    expect(session?.codexRateLimits).toBeUndefined();
    expect("codexRateLimits" in (session ?? {})).toBe(false);
  });

  it("omits the field when rate_limits is absent from the event", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z"),
      ],
      { sessionId: "codex-rl-absent" }
    );
    expect(session).not.toBeNull();
    expect(session?.codexRateLimits).toBeUndefined();
  });

  it("keeps the LATEST well-formed snapshot across events", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", {
          primary: {
            used_percent: 3.0,
            window_minutes: 300,
            resets_at: 1_780_960_632,
          },
          secondary: null,
        }),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: {
            used_percent: 42.5,
            window_minutes: 300,
            resets_at: 1_780_960_999,
          },
          secondary: {
            used_percent: 7.0,
            window_minutes: 10_080,
            resets_at: 1_781_547_999,
          },
        }),
      ],
      { sessionId: "codex-rl-latest" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(42.5);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(7.0);
  });

  it("keeps the last good snapshot when a later event is null/malformed", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", null),
        tokenCountLine("2026-06-08T13:52:03.000Z", { limit_id: "codex" }),
      ],
      { sessionId: "codex-rl-lastgood" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(3.0);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(0.0);
  });

  it("degrades malformed window fields to null without throwing", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", {
          primary: {
            used_percent: "lots",
            window_minutes: 300,
            resets_at: Number.NaN,
          },
          secondary: "nope",
        }),
      ],
      { sessionId: "codex-rl-malformed" }
    );
    expect(session?.codexRateLimits).toEqual({
      primary: {
        used_percent: null,
        window_minutes: 300,
        resets_at: null,
      },
      secondary: null,
    });
  });

  it("omits the field when the block has neither primary nor secondary", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", {
          limit_id: "codex",
          plan_type: "prolite",
        }),
      ],
      { sessionId: "codex-rl-empty-block" }
    );
    expect(session?.codexRateLimits).toBeUndefined();
  });
});

describe("parseCodexRollout rate_limits last-good preservation (FEA-3702)", () => {
  it("preserves last-good when a later window is an all-null (garbage) object", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: { garbage: true },
        }),
      ],
      { sessionId: "codex-rl-garbage-window" }
    );
    expect(session?.codexRateLimits).toEqual({
      primary: {
        used_percent: 3.0,
        window_minutes: 300,
        resets_at: 1_780_960_632,
      },
      secondary: {
        used_percent: 0.0,
        window_minutes: 10_080,
        resets_at: 1_781_547_432,
      },
    });
    expect(session?.parseQuality?.malformedRateLimits).toBe(1);
  });

  it("resumes on the next good window after a malformed one", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: { garbage: true },
          secondary: 12_345,
        }),
        tokenCountLine("2026-06-08T13:52:03.000Z", {
          primary: {
            used_percent: 55.5,
            window_minutes: 300,
            resets_at: 1_780_999_999,
          },
          secondary: {
            used_percent: 9.0,
            window_minutes: 10_080,
            resets_at: 1_781_599_999,
          },
        }),
      ],
      { sessionId: "codex-rl-resume" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(55.5);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(9.0);
    expect(session?.parseQuality?.malformedRateLimits).toBe(1);
  });

  it("applies a partial update atomically, preserving the untouched sibling", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: {
            used_percent: 80.0,
            window_minutes: 300,
            resets_at: 1_780_970_000,
          },
        }),
      ],
      { sessionId: "codex-rl-partial" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(80.0);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(0.0);
    expect(session?.codexRateLimits?.secondary?.window_minutes).toBe(10_080);
    expect(session?.parseQuality?.malformedRateLimits).toBeUndefined();
  });

  it("preserves last-good across a reset-boundary window with only resets_at", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: { resets_at: 1_780_990_000 },
        }),
      ],
      { sessionId: "codex-rl-reset" }
    );
    expect(session?.codexRateLimits?.primary?.resets_at).toBe(1_780_990_000);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(0.0);
    expect(session?.parseQuality?.malformedRateLimits).toBeUndefined();
  });

  it("keeps last-good across a reordered/interleaved malformed record", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", { primary: {} }),
        tokenCountLine("2026-06-08T13:52:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:53:03.000Z", "not-an-object"),
      ],
      { sessionId: "codex-rl-reordered" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(3.0);
    expect(session?.codexRateLimits?.secondary?.used_percent).toBe(0.0);
    expect(session?.parseQuality?.malformedRateLimits).toBe(2);
  });

  it("tolerates unknown/version-skewed extra fields on a valid window", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", {
          limit_id: "codex",
          some_future_field: { nested: true },
          primary: {
            used_percent: 12.0,
            window_minutes: 300,
            resets_at: 1_780_960_632,
            future_slot: "ignored",
          },
        }),
      ],
      { sessionId: "codex-rl-version-skew" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(12.0);
    expect(session?.codexRateLimits?.primary).toEqual({
      used_percent: 12.0,
      window_minutes: 300,
      resets_at: 1_780_960_632,
    });
    expect(session?.parseQuality?.malformedRateLimits).toBeUndefined();
  });

  it("counts a non-object rate_limits block as one malformed record", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", "garbage"),
      ],
      { sessionId: "codex-rl-nonobject-block" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(3.0);
    expect(session?.parseQuality?.malformedRateLimits).toBe(1);
  });

  it("does not count absent/null blocks as malformed", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", null),
        tokenCountLine("2026-06-08T13:52:03.000Z"),
      ],
      { sessionId: "codex-rl-absent-not-malformed" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(3.0);
    expect(session?.parseQuality?.malformedRateLimits).toBeUndefined();
  });

  it("does not count a present block with explicitly-null windows as malformed", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", {
          limit_id: "premium",
          limit_name: null,
          primary: null,
          secondary: null,
          credits: { has_credits: false, unlimited: false, balance: null },
          plan_type: null,
          rate_limit_reached_type: null,
        }),
      ],
      { sessionId: "codex-rl-null-windows-not-malformed" }
    );
    expect(session?.codexRateLimits).toBeUndefined();
    expect(session?.parseQuality?.malformedRateLimits).toBeUndefined();
  });

  it("still counts a block whose only present window slot is invalid", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-06-08T13:50:00.000Z"),
        tokenCountLine("2026-06-08T13:50:03.000Z", GOLDEN_RATE_LIMITS),
        tokenCountLine("2026-06-08T13:51:03.000Z", {
          primary: {},
          secondary: null,
        }),
      ],
      { sessionId: "codex-rl-mixed-null-and-invalid" }
    );
    expect(session?.codexRateLimits?.primary?.used_percent).toBe(3.0);
    expect(session?.parseQuality?.malformedRateLimits).toBe(1);
  });
});

describe("parseCodexRollout model_context_window (FEA-3525)", () => {
  function tokenCountLine(
    timestamp: string,
    info: Record<string, unknown>
  ): string {
    return JSON.stringify({
      type: "event_msg",
      timestamp,
      payload: { type: "token_count", info },
    });
  }

  const baseTotals = {
    total_token_usage: {
      input_tokens: 100,
      cached_input_tokens: 20,
      output_tokens: 30,
      reasoning_output_tokens: 5,
    },
  };

  it("captures model_context_window when present", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-07-09T12:00:00.000Z"),
        tokenCountLine("2026-07-09T12:00:03.000Z", {
          ...baseTotals,
          model_context_window: 258_400,
        }),
      ],
      { sessionId: "ctx-window-present" }
    );
    expect(session?.modelContextWindow).toBe(258_400);
  });

  it("omits the field entirely when model_context_window is absent", async () => {
    const session = await parseCodexRollout(LINES, {
      sessionId: "ctx-window-absent",
    });
    expect(session?.modelContextWindow).toBeUndefined();
    expect("modelContextWindow" in (session ?? {})).toBe(false);
  });

  it("ignores malformed model_context_window values without throwing", async () => {
    for (const bad of [-1, 12.5, "258400", Number.NaN, null] as const) {
      const session = await parseCodexRollout(
        [
          sessionMetaLine("2026-07-09T12:00:00.000Z"),
          tokenCountLine("2026-07-09T12:00:03.000Z", {
            ...baseTotals,
            model_context_window: bad,
          }),
        ],
        { sessionId: `ctx-window-bad-${String(bad)}` }
      );
      expect(session?.modelContextWindow).toBeUndefined();
      expect(session?.tokensByModel["gpt-5-codex"]).toMatchObject({
        input: 80,
      });
    }
  });

  it("keeps the latest valid model_context_window across events", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-07-09T12:00:00.000Z"),
        tokenCountLine("2026-07-09T12:00:03.000Z", {
          ...baseTotals,
          model_context_window: 200_000,
        }),
        tokenCountLine("2026-07-09T12:00:04.000Z", {
          ...baseTotals,
          model_context_window: -5,
        }),
        tokenCountLine("2026-07-09T12:00:05.000Z", {
          ...baseTotals,
          model_context_window: 258_400,
        }),
      ],
      { sessionId: "ctx-window-latest" }
    );
    expect(session?.modelContextWindow).toBe(258_400);
  });

  it("captures the window even when the event carries no usable totals", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-07-09T12:00:00.000Z"),
        tokenCountLine("2026-07-09T12:00:03.000Z", {
          model_context_window: 258_400,
        }),
      ],
      { sessionId: "ctx-window-no-totals" }
    );
    expect(session?.modelContextWindow).toBe(258_400);
  });

  function taskStartedLine(
    timestamp: string,
    payload: Record<string, unknown>
  ): string {
    return JSON.stringify({
      type: "event_msg",
      timestamp,
      payload: { type: "task_started", ...payload },
    });
  }

  it("captures model_context_window from task_started with no token_count events", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-07-09T12:00:00.000Z"),
        taskStartedLine("2026-07-09T12:00:01.000Z", {
          model_context_window: 258_400,
        }),
      ],
      { sessionId: "ctx-window-task-started" }
    );
    expect(session?.modelContextWindow).toBe(258_400);
  });

  it("ignores malformed task_started model_context_window without throwing", async () => {
    const session = await parseCodexRollout(
      [
        sessionMetaLine("2026-07-09T12:00:00.000Z"),
        taskStartedLine("2026-07-09T12:00:01.000Z", {
          model_context_window: -5,
        }),
      ],
      { sessionId: "ctx-window-task-started-bad" }
    );
    expect(session?.modelContextWindow).toBeUndefined();
    expect("modelContextWindow" in (session ?? {})).toBe(false);
  });
});

function sessionMetaLine(timestamp: string): string {
  return JSON.stringify({
    type: "session_meta",
    timestamp,
    payload: { cwd: "/workspace/proj" },
  });
}

function compactedLine(timestamp: string): string {
  return JSON.stringify({
    timestamp,
    type: "compacted",
    payload: {
      message: "",
      replacement_history: [
        {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: "summarized history" }],
        },
      ],
    },
  });
}

function contextCompactedLine(timestamp: string): string {
  return JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: { type: "context_compacted" },
  });
}

describe("FEA-3708 codexForkedFromId lineage", () => {
  const rolloutLines = (
    sessionMetaPayload: Record<string, unknown>
  ): string[] => [
    JSON.stringify({
      type: "session_meta",
      timestamp: "2026-07-09T12:00:00.000Z",
      payload: {
        cwd: "/home/me/proj",
        cli_version: "1.2.3",
        ...sessionMetaPayload,
      },
    }),
    JSON.stringify({
      type: "turn_context",
      timestamp: "2026-07-09T12:00:00.500Z",
      payload: { model: "gpt-5-codex" },
    }),
    JSON.stringify({
      type: "response_item",
      timestamp: "2026-07-09T12:00:01.000Z",
      payload: {
        type: "message",
        role: "user",
        content: [{ type: "input_text", text: "hello" }],
      },
    }),
  ];

  it("omits codexForkedFromId for a root rollout (no fork lineage)", async () => {
    const session = await parseCodexRollout(rolloutLines({}), {
      sessionId: "fork-root",
    });
    expect(session).not.toBeNull();
    expect(session?.codexForkedFromId).toBeUndefined();
    expect(session).not.toHaveProperty("codexForkedFromId");
  });

  it("captures session_meta.forked_from_id as the parent-rollout lineage pointer", async () => {
    const parentRolloutId = "cc6c71e9-9fab-7224-a59c-ea11c5b76b33";
    const session = await parseCodexRollout(
      rolloutLines({ forked_from_id: parentRolloutId }),
      { sessionId: "fork-child" }
    );
    expect(session?.codexForkedFromId).toBe(parentRolloutId);
  });

  it("keeps the first forked_from_id when several session_meta records appear", async () => {
    const lines = [
      ...rolloutLines({ forked_from_id: "parent-a" }),
      JSON.stringify({
        type: "session_meta",
        timestamp: "2026-07-09T12:00:02.000Z",
        payload: { forked_from_id: "parent-b" },
      }),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "fork-first" });
    expect(session?.codexForkedFromId).toBe("parent-a");
  });

  it("does not treat a subagent-spawn link as a fork (forked_from_id == parent_thread_id)", async () => {
    const parentThread = "0bad741d-260f-7f22-82b9-6b6316da01f6";
    const session = await parseCodexRollout(
      rolloutLines({
        forked_from_id: parentThread,
        source: {
          subagent: { thread_spawn: { parent_thread_id: parentThread } },
        },
      }),
      { sessionId: "fork-subagent" }
    );
    expect(session?.codexForkedFromId).toBeUndefined();
  });

  it("treats an empty forked_from_id as absent", async () => {
    const session = await parseCodexRollout(
      rolloutLines({ forked_from_id: "" }),
      { sessionId: "fork-empty" }
    );
    expect(session?.codexForkedFromId).toBeUndefined();
  });

  it("preserves a stable codexForkedFromId across a deterministic reparse", async () => {
    const lines = rolloutLines({ forked_from_id: "parent-stable" });
    const first = await parseCodexRollout(lines, { sessionId: "fork-reparse" });
    const second = await parseCodexRollout(lines, {
      sessionId: "fork-reparse",
    });
    expect(first?.codexForkedFromId).toBe("parent-stable");
    expect(second?.codexForkedFromId).toBe(first?.codexForkedFromId);
  });
});

describe("parseQuality.unknownRecords (FEA-3713)", () => {
  const unknownLine = (timestamp: string): string =>
    JSON.stringify({ timestamp, heartbeat: true });

  const baseLines = [
    JSON.stringify({
      type: "session_meta",
      timestamp: "2026-07-09T12:00:00.000Z",
      payload: { cwd: "/home/me/proj", cli_version: "1.2.3" },
    }),
    JSON.stringify({
      type: "turn_context",
      timestamp: "2026-07-09T12:00:00.500Z",
      payload: { model: "gpt-5-codex" },
    }),
    JSON.stringify({
      type: "response_item",
      timestamp: "2026-07-09T12:00:01.000Z",
      payload: {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "hi" }],
      },
    }),
  ];

  it("omits unknownRecords for a rollout the parser fully recognizes", async () => {
    const session = await parseCodexRollout(baseLines, {
      sessionId: "uk-clean",
    });
    expect(session?.parseQuality?.unknownRecords).toBeUndefined();
    expect(session?.parseQuality).not.toHaveProperty("unknownRecords");
  });

  it("counts a valid-but-unroutable record instead of dropping it silently", async () => {
    const session = await parseCodexRollout(
      [...baseLines, unknownLine("2026-07-09T12:00:02.000Z")],
      { sessionId: "uk-one" }
    );
    expect(session?.parseQuality?.malformedLines).toBe(0);
    expect(session?.parseQuality?.unknownRecords).toBe(1);
  });

  it("cannot report a cleaner session as more unknown evidence is appended", async () => {
    const counts: number[] = [];
    for (let extra = 0; extra <= 3; extra++) {
      const lines = [...baseLines];
      for (let i = 0; i < extra; i++) {
        lines.push(unknownLine(`2026-07-09T12:00:1${i}.000Z`));
      }
      const session = await parseCodexRollout(lines, {
        sessionId: `uk-mono-${extra}`,
      });
      counts.push(session?.parseQuality?.unknownRecords ?? 0);
    }
    expect(counts).toEqual([0, 1, 2, 3]);
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    }
  });
});

function mcpBeginLine(
  timestamp: string,
  callId: string,
  server: string,
  tool: string,
  args: Record<string, unknown> = {}
): string {
  return JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "mcp_tool_call_begin",
      call_id: callId,
      invocation: { server, tool, arguments: args },
    },
  });
}

function mcpEndLine(
  timestamp: string,
  callId: string,
  outputText: string,
  isError = false
): string {
  return JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "mcp_tool_call_end",
      call_id: callId,
      result: isError
        ? { is_error: true, error: outputText }
        : { Ok: { content: [{ type: "text", text: outputText }] } },
    },
  });
}

function mcpBeginLineNoId(
  timestamp: string,
  server: string,
  tool: string
): string {
  return JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: {
      type: "mcp_tool_call_begin",
      invocation: { server, tool, arguments: {} },
    },
  });
}

function mcpEndLineNoId(timestamp: string, outputText: string): string {
  return JSON.stringify({
    timestamp,
    type: "event_msg",
    payload: { type: "mcp_tool_call_end", output: outputText },
  });
}

function mcpTool(
  session: Awaited<ReturnType<typeof parseCodexRollout>>,
  name: string
) {
  return session?.toolUses.find((t) => t.name === name);
}

describe("parseCodexRollout MCP call-id correlation (FEA-3701)", () => {
  it("correlates interleaved MCP outputs to the right call by id — A-begin, B-begin, A-end, B-end", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpBeginLine("2026-07-09T12:00:02.000Z", "call_B", "srv", "beta"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_A", "OUTPUT_A"),
      mcpEndLine("2026-07-09T12:00:04.000Z", "call_B", "OUTPUT_B"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    const toolA = mcpTool(session, "srv__alpha");
    const toolB = mcpTool(session, "srv__beta");
    expect(toolA?.output).toContain("OUTPUT_A");
    expect(toolA?.output).not.toContain("OUTPUT_B");
    expect(toolB?.output).toContain("OUTPUT_B");
    expect(toolB?.output).not.toContain("OUTPUT_A");
    expect(session?.parseQuality?.orphanedToolOutputs).toBeUndefined();
    expect(session?.parseQuality?.ambiguousToolOutputs).toBeUndefined();
  });

  it("correlates interleaved MCP outputs in the OTHER completion order — B-end, A-end", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpBeginLine("2026-07-09T12:00:02.000Z", "call_B", "srv", "beta"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_B", "OUTPUT_B"),
      mcpEndLine("2026-07-09T12:00:04.000Z", "call_A", "OUTPUT_A"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toContain("OUTPUT_A");
    expect(mcpTool(session, "srv__beta")?.output).toContain("OUTPUT_B");
  });

  it("correlates three interleaved MCP calls, all completing out of call order", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_1", "srv", "one"),
      mcpBeginLine("2026-07-09T12:00:02.000Z", "call_2", "srv", "two"),
      mcpBeginLine("2026-07-09T12:00:03.000Z", "call_3", "srv", "three"),
      mcpEndLine("2026-07-09T12:00:04.000Z", "call_2", "OUT_2"),
      mcpEndLine("2026-07-09T12:00:05.000Z", "call_3", "OUT_3"),
      mcpEndLine("2026-07-09T12:00:06.000Z", "call_1", "OUT_1"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__one")?.output).toContain("OUT_1");
    expect(mcpTool(session, "srv__two")?.output).toContain("OUT_2");
    expect(mcpTool(session, "srv__three")?.output).toContain("OUT_3");
  });

  it("propagates the error flag to the correct interleaved call", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpBeginLine("2026-07-09T12:00:02.000Z", "call_B", "srv", "beta"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_A", "boom", true),
      mcpEndLine("2026-07-09T12:00:04.000Z", "call_B", "OK_B"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.isError).toBe(true);
    expect(mcpTool(session, "srv__beta")?.isError).toBe(false);
  });

  it("drops an orphan MCP output (unknown call_id) instead of cross-assigning it", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpEndLine("2026-07-09T12:00:02.000Z", "call_GHOST", "STRAY"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toBeUndefined();
    expect(session?.parseQuality?.orphanedToolOutputs).toBe(1);
  });

  it("ignores a duplicate MCP end for an already-completed call id", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpEndLine("2026-07-09T12:00:02.000Z", "call_A", "FIRST"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_A", "SECOND"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toContain("FIRST");
    expect(mcpTool(session, "srv__alpha")?.output).not.toContain("SECOND");
    expect(session?.parseQuality?.orphanedToolOutputs).toBeUndefined();
    expect(session?.parseQuality?.ambiguousToolOutputs).toBeUndefined();
  });

  it("falls back to positional matching for legacy identifier-free MCP data, flagging it ambiguous", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLineNoId("2026-07-09T12:00:01.000Z", "srv", "alpha"),
      mcpEndLineNoId("2026-07-09T12:00:02.000Z", "LEGACY_OUT"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toBe("LEGACY_OUT");
    expect(session?.parseQuality?.ambiguousToolOutputs).toBe(1);
  });

  it("does not cross-assign when only ONE of an interleaved pair carries an id", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpBeginLineNoId("2026-07-09T12:00:02.000Z", "srv", "beta"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_A", "OUTPUT_A"),
      mcpEndLineNoId("2026-07-09T12:00:04.000Z", "OUTPUT_B"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toContain("OUTPUT_A");
    expect(mcpTool(session, "srv__beta")?.output).toBe("OUTPUT_B");
    expect(session?.parseQuality?.ambiguousToolOutputs).toBe(1);
  });

  it("leaves a missing-end MCP call with no output (partial session), no cross-assign", async () => {
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      mcpBeginLine("2026-07-09T12:00:01.000Z", "call_A", "srv", "alpha"),
      mcpBeginLine("2026-07-09T12:00:02.000Z", "call_B", "srv", "beta"),
      mcpEndLine("2026-07-09T12:00:03.000Z", "call_B", "OUTPUT_B"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(mcpTool(session, "srv__alpha")?.output).toBeUndefined();
    expect(mcpTool(session, "srv__beta")?.output).toContain("OUTPUT_B");
  });

  it("correlates interleaved function_call/output response items by call_id (modern path)", async () => {
    const fnCall = (ts: string, callId: string, name: string) =>
      JSON.stringify({
        timestamp: ts,
        type: "response_item",
        payload: {
          type: "function_call",
          call_id: callId,
          name,
          arguments: "{}",
        },
      });
    const fnOutput = (ts: string, callId: string, output: string) =>
      JSON.stringify({
        timestamp: ts,
        type: "response_item",
        payload: { type: "function_call_output", call_id: callId, output },
      });
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      fnCall("2026-07-09T12:00:01.000Z", "call_A", "alpha"),
      fnCall("2026-07-09T12:00:02.000Z", "call_B", "beta"),
      fnOutput("2026-07-09T12:00:03.000Z", "call_B", "OUTPUT_B"),
      fnOutput("2026-07-09T12:00:04.000Z", "call_A", "OUTPUT_A"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    const toolA = session?.toolUses.find((t) => t.name === "alpha");
    const toolB = session?.toolUses.find((t) => t.name === "beta");
    expect(toolA?.output).toBe("OUTPUT_A");
    expect(toolB?.output).toBe("OUTPUT_B");
    expect(session?.parseQuality?.orphanedToolOutputs).toBeUndefined();
  });

  it("drops an orphan function_call_output instead of last-wins cross-assign", async () => {
    const fnCall = (ts: string, callId: string, name: string) =>
      JSON.stringify({
        timestamp: ts,
        type: "response_item",
        payload: {
          type: "function_call",
          call_id: callId,
          name,
          arguments: "{}",
        },
      });
    const fnOutput = (ts: string, callId: string, output: string) =>
      JSON.stringify({
        timestamp: ts,
        type: "response_item",
        payload: { type: "function_call_output", call_id: callId, output },
      });
    const lines = [
      sessionMetaLine("2026-07-09T12:00:00.000Z"),
      fnCall("2026-07-09T12:00:01.000Z", "call_A", "alpha"),
      fnOutput("2026-07-09T12:00:02.000Z", "call_GHOST", "STRAY"),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "s" });

    expect(
      session?.toolUses.find((t) => t.name === "alpha")?.output
    ).toBeUndefined();
    expect(session?.parseQuality?.orphanedToolOutputs).toBe(1);
  });
});
