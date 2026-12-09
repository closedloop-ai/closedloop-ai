import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import path from "node:path";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, describe, test, vi } from "vitest";
import { defaultCollectors } from "../src/main/collectors/engine/default-collectors.js";
import { createGrokCollector } from "../src/main/collectors/grok/grok-collector.js";
import { parseGrokSession } from "../src/main/collectors/grok/grok-parser.js";
import { narrowHarness } from "../src/main/collectors/types.js";
import {
  chunk,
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

const XAI_EXTENSION_METHOD = "_x.ai/session/update";
const PLAIN_METHOD = "session/update";
const IMPORT_FAILED_LINE = /^collector grok import failed: /;

function turnCompleted(seconds: number, method: string): Json {
  return {
    timestamp: T0 + seconds * 1000,
    method,
    params: {
      sessionId: SESSION_ID,
      update: { sessionUpdate: "turn_completed", stop_reason: "end_turn" },
    },
  };
}

function isoAt(seconds: number): string {
  return new Date(T0 + seconds * 1000).toISOString();
}

const DROPPED_USAGE: Json = {
  session: {
    modelUsage: {
      [MODEL]: { inputTokens: 10, cachedReadTokens: 20, outputTokens: 1 },
    },
  },
};

const originalGrokHome = process.env.GROK_HOME;

afterEach(async () => {
  if (originalGrokHome === undefined) {
    Reflect.deleteProperty(process.env, "GROK_HOME");
  } else {
    process.env.GROK_HOME = originalGrokHome;
  }
  await cleanupTempDirs();
});

describe("turn boundaries", () => {
  test.each([XAI_EXTENSION_METHOD, PLAIN_METHOD])(
    "an agent chunk after turn_completed (%s) opens a new assistant message",
    async (method) => {
      const root = makeTempDir("grok-turn-boundary-");
      const source = writeSession(root, SESSION_ID, {
        summary: SUMMARY,
        updates: [
          update(1, chunk("agent_message_chunk", "first")),
          turnCompleted(2, method),
          update(3, chunk("agent_message_chunk", "second")),
        ],
      });

      const session = await parseGrokSession(source);

      assert.ok(session);
      assert.equal(session.assistantMessages, 2);
      assert.deepEqual(
        session.messages.map((m) => [m.role, m.text]),
        [
          ["assistant", "first"],
          ["assistant", "second"],
        ]
      );
    }
  );
});

describe("synthetic prompts", () => {
  test.each([
    [{ syntheticPrompt: true }, 0, "system"],
    [{ syntheticPrompt: false }, 1, "human"],
    [{}, 1, "human"],
  ])(
    "a user chunk with _meta %j counts %i human prompts",
    async (meta, humans, role) => {
      const root = makeTempDir("grok-synthetic-prompt-");
      const source = writeSession(root, SESSION_ID, {
        summary: SUMMARY,
        updates: [
          update(0, {
            ...chunk("user_message_chunk", "continue"),
            _meta: { modelId: MODEL, promptIndex: 0, ...meta },
          }),
          update(1, chunk("agent_message_chunk", "ok")),
        ],
      });

      const session = await parseGrokSession(source);

      assert.ok(session);
      assert.equal(session.userMessages, humans);
      assert.equal(session.messages[0]?.role, role);
    }
  );
});

describe("chat-history prompts", () => {
  test("merge into messages at the start of the turn each opened", async () => {
    const root = makeTempDir("grok-prompt-order-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(1, chunk("agent_message_chunk", "reply one")),
        turnCompleted(2, XAI_EXTENSION_METHOD),
        update(3, chunk("agent_message_chunk", "reply two")),
      ],
      chatHistory: [
        { type: "user", content: "prompt one" },
        { type: "user", content: "injected", synthetic_reason: "reminder" },
        { type: "assistant", content: "reply one" },
        { type: "user", content: "prompt two", prompt_index: 1 },
        { type: "user", content: "never reached", prompt_index: 7 },
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 3);
    assert.deepEqual(
      session.messages.map((m) => [m.role, m.text, m.timestamp]),
      [
        ["human", "prompt one", isoAt(1)],
        ["assistant", "reply one", isoAt(1)],
        ["human", "prompt two", isoAt(3)],
        ["assistant", "reply two", isoAt(3)],
        ["human", "never reached", null],
      ]
    );
  });

  test("are not read when the update stream carries the prompt", async () => {
    const root = makeTempDir("grok-prompt-in-updates-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(0, chunk("user_message_chunk", "typed")),
        update(1, chunk("agent_message_chunk", "reply")),
      ],
      chatHistory: [{ type: "user", content: "typed" }],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 1);
    assert.deepEqual(
      session.messages.map((m) => m.role),
      ["human", "assistant"]
    );
  });
});

describe("turn indexing for chat-history prompts", () => {
  test("a non-conversation line after turn_completed opens no phantom turn", async () => {
    const root = makeTempDir("grok-no-phantom-turn-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(1, chunk("agent_message_chunk", "reply one")),
        turnCompleted(2, XAI_EXTENSION_METHOD),
        update(3, { sessionUpdate: "usage_update", used: 1 }),
        update(4, { sessionUpdate: "available_commands_update" }),
        update(5, chunk("agent_message_chunk", "reply two")),
      ],
      chatHistory: [
        { type: "user", content: "prompt one", prompt_index: 0 },
        { type: "user", content: "prompt two", prompt_index: 1 },
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.deepEqual(
      session.messages.map((m) => [m.text, m.timestamp]),
      [
        ["prompt one", isoAt(1)],
        ["reply one", isoAt(1)],
        ["prompt two", isoAt(5)],
        ["reply two", isoAt(5)],
      ]
    );
  });

  test("a prompt without prompt_index skips the turn a host chunk opened", async () => {
    const root = makeTempDir("grok-host-turn-index-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(1, chunk("agent_message_chunk", "reply one")),
        turnCompleted(2, XAI_EXTENSION_METHOD),
        update(3, {
          ...chunk("user_message_chunk", "auto"),
          _meta: { hostTurn: true },
        }),
        update(4, chunk("agent_message_chunk", "host reply")),
        turnCompleted(5, XAI_EXTENSION_METHOD),
        update(6, chunk("agent_message_chunk", "reply two")),
      ],
      chatHistory: [
        { type: "user", content: "prompt one" },
        { type: "user", content: "prompt two" },
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 2);
    assert.deepEqual(
      session.messages.map((m) => [m.role, m.text, m.timestamp]),
      [
        ["human", "prompt one", isoAt(1)],
        ["assistant", "reply one", isoAt(1)],
        ["system", "auto", isoAt(3)],
        ["assistant", "host reply", isoAt(4)],
        ["human", "prompt two", isoAt(6)],
        ["assistant", "reply two", isoAt(6)],
      ]
    );
  });

  test("chat-history prompt times join messageTimestamps in order", async () => {
    const root = makeTempDir("grok-prompt-timestamps-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      updates: [
        update(1, chunk("agent_message_chunk", "reply one")),
        turnCompleted(2, XAI_EXTENSION_METHOD),
        update(3, chunk("agent_message_chunk", "reply two")),
      ],
      chatHistory: [
        { type: "user", content: "prompt one" },
        { type: "user", content: "prompt two" },
        { type: "user", content: "never reached", prompt_index: 9 },
      ],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.equal(session.userMessages, 3);
    assert.deepEqual(session.messageTimestamps, [
      isoAt(1),
      isoAt(1),
      isoAt(3),
      isoAt(3),
    ]);
  });
});

describe("session identity", () => {
  test("is the directory name even when summary.json names another id", async () => {
    const root = makeTempDir("grok-id-mismatch-");
    const source = writeSession(root, SESSION_ID, {
      summary: { ...SUMMARY, info: { id: "some-other-id", cwd: "/w" } },
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });

    const session = await parseGrokSession(source);

    assert.equal(session?.sessionId, SESSION_ID);
    assert.equal(
      createGrokCollector().sessionIdForSource?.(source),
      session?.sessionId
    );
  });
});

describe("dropped token rows", () => {
  test("are reported on the collector log, naming the model and usage.json", async () => {
    const root = makeTempDir("grok-dropped-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: DROPPED_USAGE,
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const log = vi.fn<(message: string) => void>();

    const [session] = await createGrokCollector({ log }).parse(source);

    assert.deepEqual(session?.tokensByModel, {});
    assert.equal(log.mock.calls.length, 1);
    const [message] = log.mock.calls[0] ?? [];
    assert.match(message ?? "", IMPORT_FAILED_LINE);
    assert.ok(message?.includes(MODEL));
    assert.ok(message?.includes(path.join(path.dirname(source), "usage.json")));
  });

  test("reach the manager's log through the production roster", async () => {
    const root = makeTempDir("grok-roster-log-");
    process.env.GROK_HOME = root;
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: DROPPED_USAGE,
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const log = vi.fn<(message: string) => void>();
    const grok = defaultCollectors(
      { stateDir: makeTempDir("grok-roster-state-") },
      log
    ).find((collector) => collector.key === Harness.Grok);
    assert.ok(grok);

    await grok.parse(source);

    assert.equal(log.mock.calls.length, 1);
  });

  test("a clean usage.json reports nothing", async () => {
    const root = makeTempDir("grok-clean-usage-");
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: { session: { inputTokens: 5, outputTokens: 1 } },
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const log = vi.fn<(message: string) => void>();

    await createGrokCollector({ log }).parse(source);

    assert.equal(log.mock.calls.length, 0);
  });

  test("a __proto__ model key survives as an own token row", async () => {
    const root = makeTempDir("grok-proto-key-");
    const usage = JSON.parse(
      '{"session":{"modelUsage":{"__proto__":{"inputTokens":4,"outputTokens":2}}}}'
    );
    const source = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage,
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });

    const session = await parseGrokSession(source);

    assert.ok(session);
    assert.ok(Object.hasOwn(session.tokensByModel, "__proto__"));
    assert.equal(
      Object.getPrototypeOf(session.tokensByModel),
      Object.prototype
    );
  });
});

describe("Grok descriptor sidecars", () => {
  test("a write to any watched file maps back to the session's updates.jsonl", () => {
    const root = makeTempDir("grok-watch-map-");
    const updatesPath = writeSession(root, SESSION_ID, {
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const sessionsRoot = path.join(root, "sessions");
    const sessionDir = path.relative(sessionsRoot, path.dirname(updatesPath));
    const { fileCollector } = narrowHarness(createGrokCollector());
    assert.ok(fileCollector?.sourcePathsForWatchEvent);

    for (const file of [
      "summary.json",
      "usage.json",
      "chat_history.jsonl",
      "updates.jsonl",
    ]) {
      assert.deepEqual(
        fileCollector.sourcePathsForWatchEvent(
          sessionsRoot,
          path.join(sessionDir, file)
        ),
        [updatesPath],
        file
      );
    }
    assert.deepEqual(
      fileCollector.sourcePathsForWatchEvent(
        sessionsRoot,
        path.join(path.dirname(updatesPath), "usage.json")
      ),
      [updatesPath]
    );
  });

  test("extraMtime is the newest of summary.json, usage.json and chat_history.jsonl", () => {
    const root = makeTempDir("grok-extra-mtime-");
    const updatesPath = writeSession(root, SESSION_ID, {
      summary: SUMMARY,
      usage: { session: { inputTokens: 1 } },
      updates: [update(0, chunk("user_message_chunk", "hi"))],
      chatHistory: [{ type: "user", content: "hi" }],
    });
    const dir = path.dirname(updatesPath);
    const older = new Date(T0);
    const newer = new Date(T0 + 60_000);
    utimesSync(path.join(dir, "summary.json"), older, older);
    utimesSync(path.join(dir, "usage.json"), newer, newer);
    utimesSync(path.join(dir, "chat_history.jsonl"), older, older);
    const { fileCollector } = narrowHarness(createGrokCollector());
    assert.ok(fileCollector?.extraMtime);

    assert.equal(fileCollector.extraMtime(updatesPath), newer.getTime());

    utimesSync(path.join(dir, "summary.json"), newer, new Date(T0 + 120_000));
    assert.equal(fileCollector.extraMtime(updatesPath), T0 + 120_000);

    utimesSync(
      path.join(dir, "chat_history.jsonl"),
      newer,
      new Date(T0 + 180_000)
    );
    assert.equal(fileCollector.extraMtime(updatesPath), T0 + 180_000);
  });

  test("extraMtime is null when neither sidecar exists", () => {
    const root = makeTempDir("grok-extra-mtime-none-");
    const updatesPath = writeSession(root, SESSION_ID, {
      updates: [update(0, chunk("user_message_chunk", "hi"))],
    });
    const { fileCollector } = narrowHarness(createGrokCollector());

    assert.equal(fileCollector?.extraMtime?.(updatesPath), null);
  });
});
