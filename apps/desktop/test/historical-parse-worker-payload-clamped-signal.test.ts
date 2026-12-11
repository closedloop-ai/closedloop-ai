import assert from "node:assert/strict";
import { test } from "vitest";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { clampSessionsForWorkerResponse } from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;
const MAX_SESSION_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxSessionArrayItems;

test("an unclamped session carries no payloadClamped key at all", () => {
  const { sessions } = clampSessionsForWorkerResponse([makeSession("small")]);

  assert.equal(
    Object.hasOwn(sessions[0], "payloadClamped"),
    false,
    "a session the clamp did not touch must not gain the key"
  );
});

test("an untouched session round-trips key-for-key, subagents included", () => {
  const session = makeSession("untouched");
  session.subagents = [
    {
      id: "sub-1",
      parentId: "untouched",
      name: "explorer",
      startedAt: "2026-01-01T00:00:00.000Z",
      endedAt: null,
      status: "completed",
    } as unknown as NonNullable<NormalizedSession["subagents"]>[number],
  ];

  const { sessions } = clampSessionsForWorkerResponse([session]);
  const [clamped] = sessions;

  assert.equal(
    Object.hasOwn(clamped, "payloadClamped"),
    false,
    "nothing in this session is over any cap, so no clamp can have occurred"
  );
  assert.deepEqual(
    Object.keys(clamped.subagents?.[0] ?? {}).sort(),
    Object.keys(session.subagents[0]).sort(),
    "a subagent the clamp did not touch must come back with the same KEYS — an injected `undefined` reads as a reduction"
  );
});

test("an array truncated to the per-array cap stamps payloadClamped", () => {
  const oversized: NormalizedSession = {
    ...makeSession("wide"),
    teams: new Array(MAX_SESSION_ARRAY_ITEMS + 1).fill("team"),
  };

  const { sessions } = clampSessionsForWorkerResponse([
    oversized,
    makeSession("narrow"),
  ]);
  const [flagged, untouched] = sessions;

  assert.equal(flagged.payloadClamped, true);
  assert.ok(
    flagged.teams.length < oversized.teams.length,
    "the flag must describe a real truncation, not be stamped speculatively"
  );
  assert.ok(flagged.teams.length <= MAX_SESSION_ARRAY_ITEMS);
  assert.equal(
    Object.hasOwn(untouched, "payloadClamped"),
    false,
    "an unclamped session in the same response stays unflagged"
  );
});

test("an oversized long-text field stamps payloadClamped", () => {
  const { sessions } = clampSessionsForWorkerResponse([
    { ...makeSession("long-name"), name: "x".repeat(MAX_LONG_TEXT_LENGTH + 1) },
    makeSession("short-name"),
  ]);
  const [flagged, untouched] = sessions;

  assert.equal(flagged.payloadClamped, true);
  assert.ok(
    flagged.name.length <= MAX_LONG_TEXT_LENGTH,
    "the text really was truncated"
  );
  assert.equal(
    Object.hasOwn(untouched, "payloadClamped"),
    false,
    "a session whose text fits keeps the key absent"
  );
});

test("the response-wide halving loop stamps only the sessions it actually shrank", () => {
  const huge = [0, 1, 2, 3, 4].map((index) => ({
    ...makeSession(`huge-${index}`),
    name: "x".repeat(MAX_LONG_TEXT_LENGTH),
  }));

  const { sessions } = clampSessionsForWorkerResponse([
    ...huge,
    makeSession("tiny"),
  ]);

  assert.equal(
    sessions.length,
    huge.length + 1,
    "every session must still fit — this case is about shrinking, not dropping"
  );
  const [tiny] = sessions.slice(huge.length);
  for (const session of sessions.slice(0, huge.length)) {
    assert.equal(
      session.payloadClamped,
      true,
      `${session.sessionId} was shrunk by the budget loop and must say so`
    );
    assert.ok(session.name.length < MAX_LONG_TEXT_LENGTH);
  }
  assert.equal(
    Object.hasOwn(tiny, "payloadClamped"),
    false,
    "a session the halving loop left byte-identical stays unflagged"
  );
});

test("the signal survives a structured clone through the .strict() boundary", () => {
  const response = createHistoricalParseWorkerParsedResponse("rq-clamp", [
    {
      ...makeSession("wide"),
      teams: new Array(MAX_SESSION_ARRAY_ITEMS + 1).fill("t"),
    },
    makeSession("narrow"),
  ]);
  assert.equal(
    response.type,
    HistoricalParseWorkerResponseType.Parsed,
    "the producer must not degrade a flagged payload to a Failed envelope"
  );

  const received = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse(structuredClone(response))
  );

  const [flagged, untouched] = received;
  assert.equal(
    flagged.payloadClamped,
    true,
    "the clamp signal must cross the process boundary intact"
  );
  assert.equal(
    Object.hasOwn(untouched, "payloadClamped"),
    false,
    "and omission must cross it too — never arriving as an injected false"
  );
});

test("a payload from an older worker that omits the key still parses", () => {
  const legacy = structuredClone(
    createHistoricalParseWorkerParsedResponse("rq-legacy", [
      makeSession("legacy"),
    ])
  );

  const [session] = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse(legacy)
  );

  assert.equal(Object.hasOwn(session, "payloadClamped"), false);
  assert.equal(session.payloadClamped ?? false, false);
});

test("the boundary rejects payloadClamped: false rather than accepting a falsified absence", () => {
  const withFalse = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "rq-false",
    sessions: [{ ...makeSession("falsified"), payloadClamped: false }],
  });

  assert.equal(withFalse.success, false);
});
