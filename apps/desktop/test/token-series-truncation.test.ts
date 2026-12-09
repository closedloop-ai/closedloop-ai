import assert from "node:assert/strict";
import { test } from "vitest";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  clampSessionsForWorkerResponse,
  fitsResponseBudget,
  summarizeWorkerResponsePayload,
} from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import {
  Harness,
  type NormalizedSession,
  type NormalizedTokenRecord,
} from "../src/main/collectors/types.js";
import { buildImportMetadata } from "../src/main/database/import-metadata-builders.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

const MODEL = "claude-opus-4-20260514";

const RECORD_COUNT = 60_000;

const BULK_SESSION_COUNT = 1000;
const BULK_RECORD_COUNT = 60;
const BULK_NAME_LENGTH = 7100;

const PER_RECORD_INPUT = 10;
const PER_RECORD_OUTPUT = 5;
const PER_RECORD_CACHE_READ = 1000;
const PER_RECORD_CACHE_WRITE = 3;

const FULL_ROLLUP = {
  input: 600_000,
  output: 300_000,
  cacheRead: 60_000_000,
  cacheWrite: 180_000,
} as const;

test("a tokenSeries past the response budget is truncated, and the truncation reconciles it with tokensByModel", () => {
  const session = sessionWithOversizedSeries("over-budget");

  assert.ok(
    session.tokenSeries.length >
      HistoricalParseWorkerLimits.maxWorkerResponseArrayItems,
    "the fixture must exceed the response-wide item budget"
  );
  assert.equal(
    fitsResponseBudget([session]),
    false,
    "the fixture must not already satisfy the budget"
  );
  assert.deepEqual(
    sumRecords(session.tokenSeries),
    { ...FULL_ROLLUP },
    "the fixture's own series must sum to the rollup it declares"
  );

  const [clamped] = clampSessionsForWorkerResponse([session]).sessions;

  assert.ok(clamped);
  assert.ok(
    clamped.tokenSeries.length < RECORD_COUNT,
    "the budget must actually have truncated the series"
  );
  assert.ok(
    clamped.tokenSeries.length <
      HistoricalParseWorkerLimits.maxSessionArrayItems,
    "the halving strategy must have reduced the series below the per-array cap"
  );
  assert.ok(
    clamped.tokenSeries.length > 0,
    "truncation degrades the series, it does not empty it"
  );
  const truncation = clamped.tokenSeriesTruncation;
  assert.ok(
    truncation,
    "a truncated series must carry its truncation, or its consumers under-count in silence"
  );

  assert.equal(
    truncation.droppedRecords + clamped.tokenSeries.length,
    RECORD_COUNT
  );

  const kept = sumRecords(clamped.tokenSeries);
  assert.deepEqual(
    {
      input: kept.input + truncation.droppedTokens.input,
      output: kept.output + truncation.droppedTokens.output,
      cacheRead: kept.cacheRead + truncation.droppedTokens.cacheRead,
      cacheWrite: kept.cacheWrite + truncation.droppedTokens.cacheWrite,
    },
    { ...FULL_ROLLUP },
    "kept series + dropped tail must equal the rollup the clamp never shrank"
  );
  assert.deepEqual(
    clamped.tokensByModel[MODEL],
    { ...FULL_ROLLUP },
    "the rollup itself must stay the FULL parse — recomputing it from the clamped series would make both numbers wrong and agreeing"
  );
});

test("the clamp's own truncation report is inside the budget it certifies", () => {
  const sessions = Array.from({ length: BULK_SESSION_COUNT }, (_, index) => ({
    ...sessionWithSeries(`bulk-${index}`, BULK_RECORD_COUNT),
    name: "x".repeat(BULK_NAME_LENGTH),
  }));
  assert.equal(
    fitsResponseBudget(sessions),
    false,
    "the fixture must drive the shrink loop, not sail under it"
  );

  const clamped = clampSessionsForWorkerResponse(sessions).sessions;

  assert.ok(
    clamped.some((session) => session.tokenSeriesTruncation),
    "at least one session must actually be stamped, or this proves nothing"
  );
  assert.ok(
    summarizeWorkerResponsePayload(clamped).textBytes >
      HistoricalParseWorkerLimits.maxWorkerResponseTextBytes - 500_000,
    "the fixture must sit near the text cap, where the reports' own bytes decide the outcome"
  );
  assert.equal(
    fitsResponseBudget(clamped),
    true,
    "what the clamp returns — reports included — must satisfy the budget it checked"
  );
  assert.equal(
    createHistoricalParseWorkerParsedResponse("rq-7534-bulk", sessions).type,
    HistoricalParseWorkerResponseType.Parsed
  );
});

test("a session whose series fits the budget carries no truncation key at all", () => {
  const session = sessionWithSeries("fits", 3);
  assert.equal(
    fitsResponseBudget([session]),
    true,
    "this fixture must NOT reach the clamp, or it proves the wrong thing"
  );

  const [clamped] = clampSessionsForWorkerResponse([session]).sessions;

  assert.ok(clamped);
  assert.equal(clamped.tokenSeries.length, 3, "a fitting series is untouched");
  assert.equal(
    Object.hasOwn(clamped, "tokenSeriesTruncation"),
    false,
    "the key must be ABSENT, not present-and-undefined, so JSON.stringify omits it"
  );
});

test("the truncation crosses the strict worker response boundary with its session", () => {
  const response = createHistoricalParseWorkerParsedResponse("rq-7534", [
    sessionWithOversizedSeries("over-budget-wire"),
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
  const [delivered] = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse(response)
  );
  assert.ok(delivered?.tokenSeriesTruncation);
  assert.ok(delivered.tokenSeriesTruncation.droppedRecords > 0);

  const legacy = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse({
      type: HistoricalParseWorkerResponseType.Parsed,
      requestId: "rq-7534-legacy",
      sessions: [makeSession("pre-iss-7534")],
    })
  );
  assert.equal(legacy[0]?.tokenSeriesTruncation, undefined);

  assert.equal(
    historicalParseWorkerResponseSchema.safeParse({
      type: HistoricalParseWorkerResponseType.Parsed,
      requestId: "rq-7534-zero",
      sessions: [
        {
          ...makeSession("zero-drop"),
          tokenSeriesTruncation: {
            droppedRecords: 0,
            droppedTokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          },
        },
      ],
    }).success,
    false
  );
});

test("the metadata blob carries the truncation beside the truncated series", () => {
  const [clamped] = clampSessionsForWorkerResponse([
    sessionWithOversizedSeries("blob"),
  ]).sessions;
  assert.ok(clamped?.tokenSeriesTruncation);

  const blob = JSON.parse(buildImportMetadata(clamped, Harness.Claude)) as {
    tokenSeriesTruncation?: unknown;
  };

  assert.deepEqual(blob.tokenSeriesTruncation, clamped.tokenSeriesTruncation);

  const untruncated = JSON.parse(
    buildImportMetadata(sessionWithSeries("blob-fits", 2), Harness.Claude)
  ) as Record<string, unknown>;
  assert.equal(Object.hasOwn(untruncated, "tokenSeriesTruncation"), false);
});

function sessionWithOversizedSeries(sessionId: string): NormalizedSession {
  return sessionWithSeries(sessionId, RECORD_COUNT);
}

function sessionWithSeries(
  sessionId: string,
  recordCount: number
): NormalizedSession {
  const tokenSeries: NormalizedTokenRecord[] = [];
  for (let index = 0; index < recordCount; index++) {
    tokenSeries.push({
      timestamp: "2026-08-21T12:00:00.000Z",
      model: MODEL,
      input: PER_RECORD_INPUT,
      output: PER_RECORD_OUTPUT,
      cacheRead: PER_RECORD_CACHE_READ,
      cacheWrite: PER_RECORD_CACHE_WRITE,
    });
  }
  return {
    ...makeSession(sessionId),
    tokenSeries,
    tokensByModel: {
      [MODEL]: {
        input: PER_RECORD_INPUT * recordCount,
        output: PER_RECORD_OUTPUT * recordCount,
        cacheRead: PER_RECORD_CACHE_READ * recordCount,
        cacheWrite: PER_RECORD_CACHE_WRITE * recordCount,
      },
    },
  };
}

function sumRecords(records: readonly NormalizedTokenRecord[]): {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
} {
  const total = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  for (const record of records) {
    total.input += record.input;
    total.output += record.output;
    total.cacheRead += record.cacheRead;
    total.cacheWrite += record.cacheWrite;
  }
  return total;
}
