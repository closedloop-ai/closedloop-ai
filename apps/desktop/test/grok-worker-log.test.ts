import assert from "node:assert/strict";
import { Harness } from "@repo/lib/harness/types";
import { afterEach, describe, test, vi } from "vitest";
import { parseHistoricalSource as boundedParseFor } from "../src/main/collectors/engine/collector-manager-pass-resources.js";
import type { HistoricalParseRunner } from "../src/main/collectors/engine/historical-parse-runner.js";
import {
  handleHistoricalParseRequest,
  resetWorkerCollectorsForTesting,
} from "../src/main/collectors/engine/historical-parse-source.js";
import {
  HistoricalParseWorkerRequestType,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { createGrokCollector } from "../src/main/collectors/grok/grok-collector.js";
import {
  chunk,
  type Json,
  MODEL,
  SESSION_ID,
  SUMMARY,
  update,
  writeSession,
} from "./grok-session-fixtures.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const IMPORT_FAILED_LINE = /^collector grok import failed: /;

const DROPPED_USAGE: Json = {
  session: {
    modelUsage: {
      [MODEL]: { inputTokens: 10, cachedReadTokens: 20, outputTokens: 1 },
    },
  },
};

const originalGrokHome = process.env.GROK_HOME;

afterEach(async () => {
  resetWorkerCollectorsForTesting();
  if (originalGrokHome === undefined) {
    Reflect.deleteProperty(process.env, "GROK_HOME");
  } else {
    process.env.GROK_HOME = originalGrokHome;
  }
  await cleanupTempDirs();
});

function seedSession(usage: Json): string {
  const root = makeTempDir("grok-worker-log-");
  process.env.GROK_HOME = root;
  return writeSession(root, SESSION_ID, {
    summary: SUMMARY,
    usage,
    updates: [update(0, chunk("user_message_chunk", "hi"))],
  });
}

async function parseInWorker(source: string) {
  const response = await handleHistoricalParseRequest({
    type: HistoricalParseWorkerRequestType.ParseSource,
    requestId: "grok-worker-log",
    collectorKey: Harness.Grok,
    source,
  });
  const received = historicalParseWorkerResponseSchema.parse(
    structuredClone(response)
  );
  if (received.type !== HistoricalParseWorkerResponseType.Parsed) {
    throw new Error(`expected a parsed response, got ${received.type}`);
  }
  return received;
}

describe("Grok worker-side log", () => {
  test("a dropped token row in the worker reaches the main collector's log", async () => {
    const source = seedSession(DROPPED_USAGE);
    const received = await parseInWorker(source);
    assert.equal(received.collectorLog?.length, 1);

    const runner: HistoricalParseRunner = {
      parseSource: () =>
        Promise.resolve({
          sessions: received.sessions,
          ...(received.collectorLog
            ? { collectorLog: received.collectorLog }
            : {}),
        }),
      stop: () => undefined,
    };
    const log = vi.fn<(message: string) => void>();
    const parse = boundedParseFor(createGrokCollector({ log }), runner);

    const sessions = await parse(source, () => undefined);

    assert.equal(sessions.length, 1);
    assert.equal(log.mock.calls.length, 1);
    const [message] = log.mock.calls[0] ?? [];
    assert.match(message ?? "", IMPORT_FAILED_LINE);
    assert.ok(message?.includes(MODEL));
  });

  test("a clean parse sends no collector log and the next parse starts empty", async () => {
    const dropped = seedSession(DROPPED_USAGE);
    await parseInWorker(dropped);
    const clean = seedSession({ session: { inputTokens: 5, outputTokens: 1 } });

    const received = await parseInWorker(clean);

    assert.equal(received.collectorLog, undefined);
  });
});
