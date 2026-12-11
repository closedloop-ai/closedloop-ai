import assert from "node:assert/strict";
import { test } from "vitest";
import {
  HistoricalParseWorkerLimits,
  MIN_RESPONSE_TEXT_CAP,
  shrinkSessionText,
} from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import {
  clampSessionsForWorkerResponse,
  fitsResponseBudget,
} from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

const MAX_LONG_TEXT_LENGTH = HistoricalParseWorkerLimits.maxLongTextLength;
const MAX_SHORT_TEXT_LENGTH = HistoricalParseWorkerLimits.maxShortTextLength;
const MAX_SESSION_ARRAY_ITEMS =
  HistoricalParseWorkerLimits.maxSessionArrayItems;
const MAX_UNKNOWN_OBJECT_KEYS =
  HistoricalParseWorkerLimits.maxUnknownObjectKeys;

const COUNT_BOUND_SESSIONS = 1100;
const COUNT_BOUND_NAME_LENGTH = 8000;

test("a fixed long-text field on several sessions is shrunk to the response budget", () => {
  const sessions = [0, 1, 2, 3, 4].map((index) => ({
    ...makeSession(`big-name-${index}`),
    name: "x".repeat(MAX_LONG_TEXT_LENGTH),
  }));

  const clamped = clampSessionsForWorkerResponse(sessions).sessions;

  assert.equal(
    fitsResponseBudget(clamped),
    true,
    "the returned sessions must satisfy the response-wide budget"
  );
  assert.equal(
    clamped.length,
    5,
    "no session is dropped to make the payload fit"
  );
  const response = createHistoricalParseWorkerParsedResponse("rq-1", sessions);
  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
});

test("the fixed-field strategy floors at identifier width", () => {
  const session: NormalizedSession = {
    ...makeSession("identity"),
    cwd: `/repo/${"d".repeat(MAX_SHORT_TEXT_LENGTH - 6)}`,
    name: "x".repeat(MAX_LONG_TEXT_LENGTH),
  };

  const shrunk = shrinkSessionText(session, MIN_RESPONSE_TEXT_CAP);

  assert.equal(shrunk.sessionId, "identity");
  assert.equal(
    shrunk.cwd,
    session.cwd,
    "a field at exactly the short-text cap is left whole"
  );
  assert.ok(
    (shrunk.name?.length ?? 0) <= MIN_RESPONSE_TEXT_CAP,
    "a long-text field IS shrunk at the floor"
  );
});

test("an oversized long-text field no longer fails the whole response", () => {
  const response = createHistoricalParseWorkerParsedResponse("rq-2", [
    {
      ...makeSession("oversized-name"),
      name: "x".repeat(MAX_LONG_TEXT_LENGTH + 1),
    },
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
});

test("session arrays are trimmed to the cap before their content is clamped", () => {
  const overCap = MAX_SESSION_ARRAY_ITEMS + 10_000;
  const counter = { reads: 0 };
  const session: NormalizedSession = {
    ...makeSession("wide-arrays"),
    teams: countingArray(overCap, counter, "team"),
  };

  clampSessionsForWorkerResponse([session]);

  assert.ok(
    counter.reads <= MAX_SESSION_ARRAY_ITEMS,
    `expected at most ${MAX_SESSION_ARRAY_ITEMS} element reads, got ${counter.reads}`
  );
});

test("a source over budget on session COUNT alone delivers its prefix instead of failing whole", () => {
  const sessions = Array.from({ length: COUNT_BOUND_SESSIONS }, (_, index) => ({
    ...makeSession(`count-bound-${index}`),
    name: "n".repeat(COUNT_BOUND_NAME_LENGTH),
  }));
  assert.equal(
    fitsResponseBudget(sessions),
    false,
    "the fixture must be over budget on count alone, or it proves nothing"
  );
  assert.ok(
    COUNT_BOUND_NAME_LENGTH < MIN_RESPONSE_TEXT_CAP,
    "the name must sit below the text floor, or the text strategy could reclaim bytes and this would not be a COUNT-bound payload"
  );

  for (const survivor of clampSessionsForWorkerResponse(sessions).sessions) {
    assert.equal(
      Object.hasOwn(survivor, "payloadClamped"),
      false,
      "a session that survived intact must not be flagged for its neighbour's loss"
    );
  }

  const response = createHistoricalParseWorkerParsedResponse(
    "rq-5854",
    sessions
  );

  assert.equal(
    response.type,
    HistoricalParseWorkerResponseType.Parsed,
    "the source must import its prefix rather than degrade to a Failed envelope"
  );
  const delivered = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse(response)
  );
  assert.ok(
    delivered.length > 0 && delivered.length < COUNT_BOUND_SESSIONS,
    `expected a partial prefix, got ${delivered.length} of ${COUNT_BOUND_SESSIONS}`
  );
  assert.equal(
    response.type === HistoricalParseWorkerResponseType.Parsed
      ? response.droppedSessions
      : undefined,
    COUNT_BOUND_SESSIONS - delivered.length,
    "the response must say exactly how many sessions it dropped"
  );
  assert.equal(fitsResponseBudget(delivered), true);
  assert.equal(
    delivered[0]?.name.length,
    COUNT_BOUND_NAME_LENGTH,
    "the text strategy must have reclaimed nothing — otherwise this payload was not COUNT-bound"
  );

  const clamped = clampSessionsForWorkerResponse(sessions).sessions;
  assert.ok(clamped.length > 0 && clamped.length < COUNT_BOUND_SESSIONS);
  assert.equal(
    fitsResponseBudget(sessions.slice(0, clamped.length + 1)),
    false,
    "the retained prefix must be MAXIMAL — one more session must not have fit"
  );
});

test("a response that fits carries no dropped-session count at all", () => {
  const response = createHistoricalParseWorkerParsedResponse("rq-5854-fits", [
    makeSession("fits-a"),
    makeSession("fits-b"),
  ]);

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
  assert.equal(
    Object.hasOwn(response, "droppedSessions"),
    false,
    "the key must be ABSENT, not present-and-zero"
  );
  assert.equal(
    historicalParseWorkerResponseSchema.safeParse({
      type: HistoricalParseWorkerResponseType.Parsed,
      requestId: "rq-5854-zero",
      sessions: [makeSession("zero-drop")],
      droppedSessions: 0,
    }).success,
    false
  );
});

test("the clamp's output satisfies the response budget for every defeat it can fix", () => {
  const adversarial: Record<string, NormalizedSession[]> = {
    "oversized long text": [0, 1, 2, 3, 4].map((index) => ({
      ...makeSession(`big-name-${index}`),
      name: "x".repeat(MAX_LONG_TEXT_LENGTH),
    })),
    "wide detail arrays": [
      {
        ...makeSession("wide"),
        messageTimestamps: Array.from(
          { length: MAX_SESSION_ARRAY_ITEMS + 5000 },
          () => "2026-08-21T12:00:00.000Z"
        ),
      },
    ],
  };

  for (const [label, sessions] of Object.entries(adversarial)) {
    assert.equal(
      fitsResponseBudget(sessions),
      false,
      `${label}: fixture must start over budget`
    );
    assert.equal(
      fitsResponseBudget(clampSessionsForWorkerResponse(sessions).sessions),
      true,
      `${label}: the clamp must return a payload the response schema accepts`
    );
  }
});

test("the one defeat the clamp cannot fix degrades to a Failed envelope, not a corrupt Parsed one", () => {
  const tokensByModel: NormalizedSession["tokensByModel"] = {};
  for (let index = 0; index < 1100; index++) {
    tokensByModel[`m${index}-${"k".repeat(8000)}`] = {
      input: 1,
      output: 1,
      cacheRead: 1,
      cacheWrite: 1,
    };
  }
  const session: NormalizedSession = {
    ...makeSession("single-session-too-big"),
    tokensByModel,
  };
  assert.equal(
    fitsResponseBudget([session]),
    false,
    "one session must be over budget on its own, or this proves nothing"
  );

  const clamped = clampSessionsForWorkerResponse([session]).sessions;

  assert.equal(
    clamped.length,
    1,
    "the input is returned unchanged — an empty list would claim the source is empty"
  );
  assert.equal(
    createHistoricalParseWorkerParsedResponse("rq-residual", [session]).type,
    HistoricalParseWorkerResponseType.Failed,
    "an unrepresentable response must fail honestly rather than ship over budget"
  );
});

test("the consumer schema rejects a metadata record over the entry cap", () => {
  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "rq-3",
    sessions: [makeSessionWithMetadata(MAX_UNKNOWN_OBJECT_KEYS + 1)],
  });

  assert.equal(result.success, false);

  assert.equal(
    historicalParseWorkerResponseSchema.safeParse({
      type: HistoricalParseWorkerResponseType.Parsed,
      requestId: "rq-3",
      sessions: [makeSessionWithMetadata(MAX_UNKNOWN_OBJECT_KEYS)],
    }).success,
    true
  );
});

function makeSessionWithMetadata(entryCount: number): NormalizedSession {
  const metadata: Record<string, unknown> = {};
  for (let index = 0; index < entryCount; index++) {
    metadata[`k${index}`] = index;
  }
  const session = makeSession("metadata-heavy");
  session.subagents = [
    {
      id: "agent-1",
      name: "Researcher",
      metadata,
    },
  ];
  return session;
}

function countingArray(
  length: number,
  counter: { reads: number },
  value: unknown
): unknown[] {
  const array = new Array<unknown>(length);
  for (let index = 0; index < length; index++) {
    Object.defineProperty(array, index, {
      enumerable: true,
      configurable: true,
      get() {
        counter.reads++;
        return value;
      },
    });
  }
  return array;
}

test("ISS-7258 detail arrays degrade instead of failing the whole source", () => {
  const overCap = MAX_SESSION_ARRAY_ITEMS + 10_000;
  const base = makeSession("iss-7258-detail-arrays");
  const session: NormalizedSession = {
    ...base,
    worktreeEntries: Array.from({ length: overCap }, (_, index) => ({
      worktreePath: `/workspace/worktrees/wt-${index}`,
      worktreeName: `wt-${index}`,
      worktreeBranch: `feat/branch-${index}`,
      originalCwd: "/workspace/project",
      preEnterOriginalCwd: "/workspace/project",
      enteredExisting: true as const,
    })),
    usageExtras: {
      ...base.usageExtras,
      efforts: Array.from({ length: overCap }, (_, index) => `tier-${index}`),
    },
  };

  const response = createHistoricalParseWorkerParsedResponse("rq-7258-arrays", [
    session,
  ]);

  assert.equal(
    response.type,
    HistoricalParseWorkerResponseType.Parsed,
    "an oversized ISS-7258 detail array must truncate, not fail the whole source"
  );
  const [delivered] = parsedSessions(
    historicalParseWorkerResponseSchema.safeParse(response)
  );
  assert.ok(
    (delivered?.worktreeEntries?.length ?? 0) < overCap,
    "worktreeEntries must have been cut"
  );
  assert.ok(
    (delivered?.usageExtras.efforts?.length ?? 0) < overCap,
    "usageExtras.efforts must have been cut"
  );
});

test("the ISS-7258 cuts do not add their keys to a session that omits them", () => {
  const base = makeSession("iss-7258-omitted");
  assert.equal("worktreeEntries" in base, false, "fixture must omit it");

  const [clamped] = clampSessionsForWorkerResponse([base]).sessions;

  assert.equal(
    "worktreeEntries" in (clamped ?? {}),
    false,
    "the clamp must not mint a worktreeEntries key on a session without one"
  );
  assert.equal(
    "efforts" in (clamped?.usageExtras ?? {}),
    false,
    "the clamp must not mint an efforts key on a session without one"
  );
});
