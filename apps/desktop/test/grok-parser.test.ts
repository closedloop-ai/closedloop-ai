import assert from "node:assert/strict";
import path from "node:path";
import { GrokDefaultModel } from "@repo/lib/harness/synthetic-model-keys";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, describe, test } from "vitest";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import { createGrokCollector } from "../src/main/collectors/grok/grok-collector.js";
import {
  getGrokSessionsDir,
  isGrokWatchedFile,
  listGrokUpdateFiles,
} from "../src/main/collectors/grok/grok-home.js";
import { parseGrokSession } from "../src/main/collectors/grok/grok-parser.js";
import { grokTokensByModel } from "../src/main/collectors/grok/grok-tokens.js";
import {
  CWD,
  chunk,
  enableGrokSessionCollection,
  ISO_T0,
  ISO_T5,
  type Json,
  MODEL,
  SESSION_ID,
  SUMMARY,
  T0,
  update,
  writeSession,
} from "./grok-session-fixtures.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const UPDATES: (Json | string)[] = [
  update(0, {
    ...chunk("user_message_chunk", "fix "),
    _meta: { modelId: MODEL, promptIndex: 0 },
  }),
  update(0, chunk("user_message_chunk", "the bug")),
  update(1, chunk("agent_thought_chunk", "thinking")),
  update(2, chunk("agent_message_chunk", "On it.")),
  update(3, {
    sessionUpdate: "tool_call",
    toolCallId: "call-1",
    title: "Execute `ls`",
    rawInput: { command: "ls" },
    _meta: {
      "x.ai/tool": {
        kind: "execute",
        label: "Run Command",
        name: "run_terminal_command",
        namespace: "grok_build",
        read_only: false,
        version: 1,
      },
    },
  }),
  update(3, { sessionUpdate: "tool_call_update", toolCallId: "call-1" }),
  update(4, {
    sessionUpdate: "tool_call_update",
    toolCallId: "call-1",
    status: "failed",
    rawOutput: { stderr: "nope" },
  }),
  update(5, {
    sessionUpdate: "tool_call",
    toolCallId: "call-2",
    title: "read_file",
    rawInput: { path: "a.ts" },
  }),
  update(5, { sessionUpdate: "hook_execution", event_name: "x", runs: [] }),
  update(5, { sessionUpdate: "turn_completed", stop_reason: "end_turn" }),
  update(5, { sessionUpdate: "some_future_kind" }),
  {
    timestamp: T0 + 5000,
    method: "_x.ai/session/update",
    params: { update: { sessionUpdate: "title", title: "x" } },
  },
  "{not json",
];

const USAGE: Json = {
  sessionId: SESSION_ID,
  session: {
    inputTokens: 1000,
    outputTokens: 50,
    cachedReadTokens: 600,
    cacheCreationTokens: 100,
    primaryModelId: MODEL,
    modelUsage: {
      [MODEL]: {
        inputTokens: 1000,
        outputTokens: 50,
        cachedReadTokens: 600,
        cacheCreationTokens: 100,
      },
    },
  },
};

const originalGrokHome = process.env.GROK_HOME;

afterEach(async () => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
  if (originalGrokHome === undefined) {
    Reflect.deleteProperty(process.env, "GROK_HOME");
  } else {
    process.env.GROK_HOME = originalGrokHome;
  }
  await cleanupTempDirs();
});

describe("parseGrokSession", () => {
  test("maps summary, updates and usage onto one NormalizedSession", async () => {
    const root = makeTempDir("grok-parse-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: USAGE,
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.sessionId, SESSION_ID);
    assert.equal(session.cwd, CWD);
    assert.equal(session.name, "grok-proj");
    assert.equal(session.model, MODEL);
    assert.equal(session.gitBranch, "feat/x");
    assert.equal(session.entrypoint, "grok");
    assert.equal(session.startedAt, ISO_T0);
    assert.equal(session.endedAt, ISO_T5);
    assert.equal(session.userMessages, 1);
    assert.equal(session.assistantMessages, 1);
    assert.equal(session.thinkingBlockCount, 1);
    assert.deepEqual(
      session.messages.map((m) => [m.role, m.text, m.isThinking ?? false]),
      [
        ["human", "fix the bug", false],
        ["assistant", "thinking", true],
        ["assistant", "On it.", false],
      ]
    );
    assert.equal(session.messages[2]?.model, MODEL);
    assert.equal(session.sessionKind, undefined);
    assert.ok(session.fileModifiedAt);
    assert.deepEqual(session.parseQuality, {
      totalLines: UPDATES.length,
      malformedLines: 1,
      truncatedFinalLine: true,
      unknownRecords: 1,
    });
  });

  test("joins tool_call_update onto its tool_call and names the tool from x.ai/tool meta", async () => {
    const root = makeTempDir("grok-tools-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.deepEqual(
      session.toolUses.map((t) => [t.name, t.providerToolUseId, t.isError]),
      [
        ["run_terminal_command", "call-1", true],
        ["read_file", "call-2", undefined],
      ]
    );
    assert.deepEqual(session.toolUses[0]?.input, { command: "ls" });
    assert.deepEqual(session.toolUses[0]?.output, { stderr: "nope" });
    assert.equal(session.toolUses[1]?.output, undefined);
  });

  test("tokens use the fresh shape: inclusive input minus both cache buckets", async () => {
    const root = makeTempDir("grok-tokens-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: USAGE,
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.deepEqual(session.tokensByModel, {
      [MODEL]: { input: 300, output: 50, cacheRead: 600, cacheWrite: 100 },
    });
  });

  test("an absent usage.json leaves tokens empty rather than zero-filled", async () => {
    const root = makeTempDir("grok-no-usage-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.deepEqual(session.tokensByModel, {});
  });

  test("carries the harness's own session_kind", async () => {
    const root = makeTempDir("grok-kind-");
    const source = writeSession(root, SESSION_ID, {
      summary: { ...SUMMARY, session_kind: "subagent" },
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.equal(session?.sessionKind, "subagent");
  });

  test("an unreadable summary falls back to the directory id and update times", async () => {
    const root = makeTempDir("grok-bad-summary-");
    const source = writeSession(root, SESSION_ID, {
      summary: "{truncated",
      updates: UPDATES,
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.sessionId, SESSION_ID);
    assert.equal(session.cwd, null);
    assert.equal(session.name, SESSION_ID);
    assert.equal(session.model, null);
    assert.equal(session.startedAt, ISO_T0);
  });

  test("takes prompts from chat_history when updates carry none, skipping synthetic ones", async () => {
    const root = makeTempDir("grok-chat-history-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [update(0, { sessionUpdate: "hook_execution", runs: [] })],
      chatHistory: [
        { type: "system", content: "sys" },
        { type: "user", content: [{ type: "text", text: "real prompt" }] },
        {
          type: "user",
          content: [{ type: "text", text: "injected" }],
          synthetic_reason: "reminder",
        },
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 1);
    assert.equal(session.assistantMessages, 0);
    assert.deepEqual(session.messages, [
      { role: "human", timestamp: null, text: "real prompt" },
    ]);
    assert.equal(session.toolUses.length, 0);
    assert.equal(session.startedAt, ISO_T0);
  });

  test("a host-turn user chunk is not a human prompt", async () => {
    const root = makeTempDir("grok-host-turn-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(0, {
          ...chunk("user_message_chunk", "auto"),
          _meta: { hostTurn: true },
        }),
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 0);
    assert.deepEqual(
      session.messages.map((m) => m.role),
      ["system"]
    );
  });

  test("drops a session with no usable timestamp anywhere", async () => {
    const root = makeTempDir("grok-empty-");
    const source = writeSession(root, SESSION_ID, { updates: ["{bad"] });

    assert.equal(await parseGrokSession(source), null);
  });
});

describe("grokTokensByModel", () => {
  test("drops a row whose cache buckets exceed its inclusive input", () => {
    const result = grokTokensByModel(
      {
        session: {
          modelUsage: {
            [MODEL]: { inputTokens: 10, cachedReadTokens: 20 },
          },
        },
      },
      MODEL
    );

    assert.deepEqual({ ...result.tokensByModel }, {});
    assert.deepEqual(result.droppedModels, [MODEL]);
  });

  test("attributes a model-less session total to the synthetic grok-default key", () => {
    const result = grokTokensByModel(
      { session: { inputTokens: 5, outputTokens: 1 } },
      null
    );

    assert.deepEqual(
      { ...result.tokensByModel },
      {
        [GrokDefaultModel]: {
          input: 5,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
        },
      }
    );
  });

  test("keeps per-model rows separate", () => {
    const result = grokTokensByModel(
      {
        session: {
          modelUsage: {
            a: { inputTokens: 3, outputTokens: 1 },
            b: { inputTokens: 4, outputTokens: 2 },
          },
        },
      },
      null
    );

    assert.deepEqual(Object.keys(result.tokensByModel).sort(), ["a", "b"]);
  });
});

describe("Grok collector descriptor", () => {
  test("lists each session's updates.jsonl under GROK_HOME and parses it", async () => {
    const root = makeTempDir("grok-home-");
    process.env.GROK_HOME = root;
    await enableGrokSessionCollection();
    const first = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: UPDATES,
    });
    const second = writeSession(root, "s-second", {
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const collector = createGrokCollector();

    assert.equal(collector.key, Harness.Grok);
    assert.deepEqual(collector.watchRoots(), [getGrokSessionsDir()]);
    assert.deepEqual(collector.listSources().sort(), [first, second].sort());
    assert.deepEqual(
      listGrokUpdateFiles(path.join(root, "sessions")).sort(),
      [first, second].sort()
    );
    assert.equal(collector.sessionIdForSource?.(second), "s-second");
    const parsed = await collector.parse(first);
    assert.equal(parsed.length, 1);
  });

  test("watches updates, summary, usage and chat history, and nothing else", () => {
    assert.equal(isGrokWatchedFile("/x/updates.jsonl"), true);
    assert.equal(isGrokWatchedFile("/x/summary.json"), true);
    assert.equal(isGrokWatchedFile("/x/usage.json"), true);
    assert.equal(isGrokWatchedFile("/x/chat_history.jsonl"), true);
    assert.equal(isGrokWatchedFile("/x/events.jsonl"), false);
    assert.equal(isGrokWatchedFile("/x/signals.json"), false);
  });

  test("an absent sessions root lists nothing", () => {
    assert.deepEqual(
      listGrokUpdateFiles(path.join(makeTempDir("grok-none-"), "sessions")),
      []
    );
  });
});
