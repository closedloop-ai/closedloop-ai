import assert from "node:assert/strict";
import { UNATTRIBUTED_SUBAGENT_ID } from "@repo/lib/harness/claude/parse-claude-subagents";
import type {
  NormalizedSession,
  NormalizedSubagent,
} from "@repo/lib/harness/types";
import { test } from "vitest";
import { pairDelegationsWithSubagents } from "../src/main/database/subagent-spawn-matching.js";

const TS = "2026-07-09T12:00:01.000Z";

function subagent(
  id: string,
  overrides: Partial<NormalizedSubagent> = {}
): NormalizedSubagent {
  return {
    id,
    parentId: null,
    name: id,
    startedAt: TS,
    endedAt: null,
    status: "completed",
    nativeSubagentId: id,
    toolUses: [],
    ...overrides,
  } as NormalizedSubagent;
}

function sessionWith(subagents: NormalizedSubagent[]): NormalizedSession {
  return {
    subagents,
    toolUses: [
      {
        name: "Agent",
        kind: "harness",
        timestamp: TS,
        input: { subagent_type: "general-purpose" },
        subagentId: null,
      },
    ],
  } as unknown as NormalizedSession;
}

test("a delegation never claims the unattributed provenance anchor", () => {
  const session = sessionWith([
    subagent(UNATTRIBUTED_SUBAGENT_ID, { type: "general-purpose" }),
  ]);

  const { pairs, representedSubagentIds } = pairDelegationsWithSubagents(
    session,
    new Map()
  );

  assert.equal(
    pairs[0]?.parserSubagent,
    null,
    "the anchor shares the delegation's timestamp and type, and must still not be paired"
  );
  assert.equal(
    representedSubagentIds.has(UNATTRIBUTED_SUBAGENT_ID),
    false,
    "the anchor must not consume a represented slot either"
  );
});

test("a real subagent is still paired when the anchor is present", () => {
  const session = sessionWith([
    subagent(UNATTRIBUTED_SUBAGENT_ID, { type: "general-purpose" }),
    subagent("agent-real", { type: "general-purpose" }),
  ]);

  const { pairs, representedSubagentIds } = pairDelegationsWithSubagents(
    session,
    new Map()
  );

  assert.equal(pairs[0]?.parserSubagent?.id, "agent-real");
  assert.equal(representedSubagentIds.has("agent-real"), true);
  assert.equal(representedSubagentIds.has(UNATTRIBUTED_SUBAGENT_ID), false);
});

test("an ordinary roster with no anchor is unaffected", () => {
  const session = sessionWith([
    subagent("agent-only", { type: "general-purpose" }),
  ]);

  const { pairs } = pairDelegationsWithSubagents(session, new Map());

  assert.equal(pairs[0]?.parserSubagent?.id, "agent-only");
});
