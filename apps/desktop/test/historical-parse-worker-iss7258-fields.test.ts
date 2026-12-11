import assert from "node:assert/strict";
import { test } from "vitest";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { normalizedSessionSchema } from "../src/main/collectors/engine/historical-parse-worker-session-schema.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  makeSession,
  parsedSessions,
} from "./historical-parse-worker-response-support.js";

const CREATED_ENTRY = {
  worktreePath: "/repo/.claude/worktrees/w1",
  worktreeName: "w1",
  worktreeBranch: "worktree-w1",
  originalCwd: "/repo",
  preEnterOriginalCwd: "/repo",
  originalBranch: "main",
  originalHeadCommit: "2f941c266adf39c4aa61e92807ef796ef6fae89d",
};

const ENTERED_ENTRY = {
  worktreePath: "/repo/.claude/worktrees/w2",
  worktreeName: "w2",
  worktreeBranch: "worktree-w2",
  originalCwd: "/repo/.claude/worktrees/w1",
  preEnterOriginalCwd: "/repo",
  enteredExisting: true as const,
};

const COMPACTION = {
  uuid: "compact-1",
  timestamp: "2026-06-07T12:01:00.000Z",
  trigger: "manual",
  preTokens: 552_254,
  postTokens: 19_491,
  cumulativeDroppedTokens: 532_763,
  durationMs: 118_054,
};

function sessionWithIss7258Fields(): NormalizedSession {
  const session = makeSession("iss-7258");
  session.compactions = [COMPACTION];
  session.worktreeEntries = [CREATED_ENTRY, ENTERED_ENTRY];
  session.sessionKind = "bg";
  session.usageExtras = { ...session.usageExtras, efforts: ["xhigh"] };
  return session;
}

function roundTrip(session: NormalizedSession) {
  return historicalParseWorkerResponseSchema.safeParse(
    createHistoricalParseWorkerParsedResponse("iss-7258-request", [session])
  );
}

test("ISS-7258 fields survive the worker response boundary with their values", () => {
  const [session] = parsedSessions(roundTrip(sessionWithIss7258Fields()));

  assert.deepEqual(session.compactions, [COMPACTION]);
  assert.deepEqual(session.worktreeEntries, [CREATED_ENTRY, ENTERED_ENTRY]);
  assert.equal(session.sessionKind, "bg");
  assert.deepEqual(session.usageExtras.efforts, ["xhigh"]);
});

test("a payload predating ISS-7258 still validates, and gains no keys", () => {
  const session = makeSession("iss-7258-legacy");
  const [parsed] = parsedSessions(roundTrip(session));

  assert.deepEqual(parsed.compactions, []);
  assert.equal("worktreeEntries" in parsed, false);
  assert.equal("sessionKind" in parsed, false);
  assert.equal("efforts" in parsed.usageExtras, false);
});

function refusalOf(session: NormalizedSession): {
  sessionSchemaAccepted: boolean;
  envelopeValid: boolean;
  envelopeType: string | null;
} {
  const result = historicalParseWorkerResponseSchema.safeParse(
    createHistoricalParseWorkerParsedResponse("iss-7258-request", [session])
  );
  return {
    sessionSchemaAccepted: normalizedSessionSchema.safeParse(session).success,
    envelopeValid: result.success,
    envelopeType: result.success ? result.data.type : null,
  };
}

const REFUSED = {
  sessionSchemaAccepted: false,
  envelopeValid: true,
  envelopeType: HistoricalParseWorkerResponseType.Failed,
};

test("the boundary is genuinely strict — an unmodelled sibling is rejected", () => {
  const session = makeSession("iss-7258-unknown") as NormalizedSession &
    Record<string, unknown>;
  session.worktreeEntriesTypo = [CREATED_ENTRY];

  assert.deepEqual(refusalOf(session), REFUSED);
});

test("a half-formed worktree entry is rejected, not carried", () => {
  const session = sessionWithIss7258Fields();
  const wire: Record<string, unknown> = session;
  const { originalHeadCommit: _dropped, ...halfFormed } = CREATED_ENTRY;
  wire.worktreeEntries = [halfFormed];

  assert.deepEqual(refusalOf(session), REFUSED);
});

test("a compaction with no metadata crosses unchanged", () => {
  const session = makeSession("iss-7258-bare-compaction");
  session.compactions = [{ uuid: "c1", timestamp: "2026-06-07T12:01:00.000Z" }];

  const [parsed] = parsedSessions(roundTrip(session));

  assert.deepEqual(parsed.compactions, [
    { uuid: "c1", timestamp: "2026-06-07T12:01:00.000Z" },
  ]);
});
