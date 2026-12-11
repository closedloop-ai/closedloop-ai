import assert from "node:assert/strict";
import { SYNTHETIC_MODEL } from "@repo/lib/harness/claude/parse-claude-accumulator";
import { test } from "vitest";
import { parseSessionFile as parseClaudeFile } from "../src/main/collectors/claude/claude-parser.js";
import { writeClaudeTranscript } from "./normalized-session-test-utils.js";

const MODEL = "claude-opus-4-5";
const CACHE_READ_PER_ROUND_TRIP = 200_000;
const SUBAGENT_FILES = 4;
const RECORDS_PER_SUBAGENT_FILE = 10;
const PARENT_ROUND_TRIPS = 2;
const FOLDED_ROUND_TRIPS =
  PARENT_ROUND_TRIPS + SUBAGENT_FILES * RECORDS_PER_SUBAGENT_FILE;

type RoundTripSeries = ReadonlyArray<{ cacheRead: number }>;

function rollupReconciles(
  totalCacheRead: number,
  statedTurns: number,
  series: RoundTripSeries
): boolean {
  const largestRoundTrip = Math.max(...series.map((entry) => entry.cacheRead));
  return totalCacheRead / statedTurns <= largestRoundTrip;
}

function assistantRecord(id: string, minute: number): unknown {
  return billableLine(id, `msg-${id}`, `req-${id}`, minute);
}

function billableLine(
  lineId: string,
  messageId: string,
  requestId: string,
  minute: number
): unknown {
  return {
    type: "assistant",
    timestamp: `2026-08-16T10:${String(minute).padStart(2, "0")}:00.000Z`,
    uuid: `uuid-${lineId}`,
    requestId,
    message: {
      id: messageId,
      model: MODEL,
      usage: {
        input_tokens: 10,
        output_tokens: 20,
        cache_read_input_tokens: CACHE_READ_PER_ROUND_TRIP,
        cache_creation_input_tokens: 0,
      },
      content: [{ type: "text", text: lineId }],
    },
  };
}

function syntheticRecord(id: string, minute: number): unknown {
  const line = billableLine(id, `msg-${id}`, `req-${id}`, minute) as {
    message: { model: string };
  };
  line.message.model = SYNTHETIC_MODEL;
  return line;
}

function openingUserLine(): unknown {
  return { type: "user", timestamp: "2026-08-16T10:00:00.000Z", cwd: "/test" };
}

function roundTripSeries(parsed: {
  tokenSeries: ReadonlyArray<{ cacheRead?: number }>;
}): RoundTripSeries {
  return parsed.tokenSeries.map((entry) => ({
    cacheRead: entry.cacheRead ?? 0,
  }));
}

function delegatingSubagentFiles(): Record<string, unknown[]> {
  const files: Record<string, unknown[]> = {};
  for (let file = 0; file < SUBAGENT_FILES; file++) {
    files[`f${file}`] = Array.from(
      { length: RECORDS_PER_SUBAGENT_FILE },
      (_, index) => assistantRecord(`s${file}-${index}`, 10 + index)
    );
  }
  return files;
}

test("non-delegating session: the rollup reconciles against its stated turn count", async () => {
  const filePath = writeClaudeTranscript("sess-no-delegation", [
    openingUserLine(),
    assistantRecord("p1", 1),
    assistantRecord("p2", 2),
    assistantRecord("p3", 3),
  ]);

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  const totalCacheRead = parsed.tokensByModel[MODEL]?.cacheRead ?? 0;
  assert.equal(
    rollupReconciles(
      totalCacheRead,
      parsed.assistantMessages,
      roundTripSeries(parsed)
    ),
    true,
    "a non-delegating session's rollup must reconcile against its stated turn count"
  );

  assert.equal(parsed.assistantMessages, 3);
  assert.equal(parsed.tokenSeries.length, 3);
  assert.equal(totalCacheRead, 3 * CACHE_READ_PER_ROUND_TRIP);
});

test("delegating session: the rollup does NOT reconcile against stated turns, and DOES against its own round-trip population", async () => {
  const filePath = writeClaudeTranscript(
    "sess-delegating",
    [openingUserLine(), assistantRecord("p1", 1), assistantRecord("p2", 2)],
    { subagents: delegatingSubagentFiles() }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  const totalCacheRead = parsed.tokensByModel[MODEL]?.cacheRead ?? 0;
  const series = roundTripSeries(parsed);

  assert.equal(
    rollupReconciles(totalCacheRead, parsed.assistantMessages, series),
    false,
    "dividing a subagent-folded rollup by parent-only turns must not read as coherent"
  );
  assert.equal(
    rollupReconciles(totalCacheRead, parsed.tokenSeries.length, series),
    true,
    "the rollup must reconcile against its own round-trip population"
  );

  assert.equal(
    parsed.assistantMessages,
    PARENT_ROUND_TRIPS,
    "stated turns count the PARENT transcript only"
  );
  assert.equal(
    parsed.tokenSeries.length,
    FOLDED_ROUND_TRIPS,
    "the token rollup spans parent + every folded subagent round-trip"
  );
  assert.equal(
    totalCacheRead,
    FOLDED_ROUND_TRIPS * CACHE_READ_PER_ROUND_TRIP,
    "every folded round-trip is billed exactly once"
  );
});

test("a synthetic turn is in neither population: it inflates no denominator and bills nothing", async () => {
  const withoutSynthetic = await parseClaudeFile(
    writeClaudeTranscript(
      "sess-no-synthetic",
      [openingUserLine(), assistantRecord("p1", 1)],
      { subagents: { a: [assistantRecord("s1", 5)] } }
    )
  );
  const withSynthetic = await parseClaudeFile(
    writeClaudeTranscript(
      "sess-with-synthetic",
      [
        openingUserLine(),
        assistantRecord("p1", 1),
        syntheticRecord("p-syn", 2),
      ],
      {
        subagents: {
          a: [assistantRecord("s1", 5), syntheticRecord("s-syn", 6)],
        },
      }
    )
  );
  assert.ok(withoutSynthetic);
  assert.ok(withSynthetic);

  assert.equal(
    withSynthetic.assistantMessages,
    withoutSynthetic.assistantMessages,
    "a synthetic turn must not enter the stated turn count"
  );
  assert.equal(
    withoutSynthetic.assistantMessages,
    1,
    "the parent's one billable turn is the stated count both sides must hold"
  );
  assert.equal(
    withSynthetic.tokenSeries.length,
    withoutSynthetic.tokenSeries.length,
    "a synthetic turn must not enter the billable round-trip population"
  );
  assert.equal(
    withSynthetic.tokensByModel[MODEL]?.cacheRead ?? 0,
    withoutSynthetic.tokensByModel[MODEL]?.cacheRead ?? 0,
    "a synthetic turn must contribute no tokens"
  );
  assert.equal(
    withSynthetic.tokensByModel[SYNTHETIC_MODEL],
    undefined,
    "a synthetic turn must not open a model row of its own"
  );
});

test("a round-trip written into both the parent and a subagent file is billed once", async () => {
  const shared = billableLine("parent-copy", "msg-shared", "req-shared", 1);
  const subagentCopy = billableLine("sub-copy", "msg-shared", "req-shared", 2);
  const filePath = writeClaudeTranscript(
    "sess-collided-round-trip",
    [openingUserLine(), shared],
    { subagents: { a: [subagentCopy, assistantRecord("s-unique", 3)] } }
  );

  const parsed = await parseClaudeFile(filePath);
  assert.ok(parsed);

  assert.equal(
    parsed.tokenSeries.length,
    2,
    "a dedup-key collision across files must not inflate the round-trip population"
  );
  assert.equal(
    parsed.tokensByModel[MODEL]?.cacheRead ?? 0,
    2 * CACHE_READ_PER_ROUND_TRIP,
    "a collided round-trip must be billed once, not once per file"
  );
  assert.equal(
    parsed.assistantMessages,
    1,
    "the parent's own turn count is unchanged by the fold"
  );
});
