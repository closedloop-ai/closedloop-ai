import assert from "node:assert/strict";
import { describe, test } from "vitest";
import type {
  NormalizedSubagent,
  NormalizedToolUse,
} from "../src/main/collectors/types.js";
import { pairDelegationsWithSubagents } from "../src/main/database/subagent-spawn-matching.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const SESSION_ID = "ambigclaim";
const CONTESTED_TOOL_USE_ID = "toolu_contested_1";
const SIBLING_TOOL_USE_ID = "toolu_sibling_1";
const SUBAGENT_TYPE = "adv-ambiguous";
const CLAIMANT_A = "agent-claimant1";
const CLAIMANT_B = "agent-claimant2";

function claimant(id: string): NormalizedSubagent {
  return {
    id,
    name: `Claude subagent ${id}`,
    type: SUBAGENT_TYPE,
    task: "contested work",
    startedAt: "2026-06-07T10:00:30.000Z",
    endedAt: "2026-06-07T10:00:40.000Z",
    metadata: { spawnedByToolUseId: CONTESTED_TOOL_USE_ID },
  };
}

function delegation(id: string): NormalizedToolUse {
  return {
    name: "Agent",
    timestamp: "2026-06-07T10:00:30.000Z",
    id,
    input: { prompt: "work", subagent_type: SUBAGENT_TYPE },
    resultTimestamp: "2026-06-07T10:00:40.000Z",
  };
}

function pairedIdsFor(
  subagents: readonly NormalizedSubagent[],
  toolUseIds: readonly string[]
): { pairedIds: (string | null)[]; representedIds: string[] } {
  const session = makePopulatedSession({
    sessionId: SESSION_ID,
    subagents: [...subagents],
    toolUses: toolUseIds.map(delegation),
  });
  const { pairs, representedSubagentIds } = pairDelegationsWithSubagents(
    session,
    new Map(
      subagents.map((sub) => [sub.id, `${SESSION_ID}-parser-sub-${sub.id}`])
    )
  );
  return {
    pairedIds: pairs.map((pair) => pair.parserSubagent?.id ?? null),
    representedIds: [...representedSubagentIds].sort(),
  };
}

describe("pairDelegationsWithSubagents under an ambiguous spawn claim", () => {
  test("the contested delegation pairs to nothing, so its invocation lands on the fallback row the agents lane kept", () => {
    const { pairedIds, representedIds } = pairedIdsFor(
      [claimant(CLAIMANT_A), claimant(CLAIMANT_B)],
      [CONTESTED_TOOL_USE_ID]
    );

    assert.deepEqual(pairedIds, [null]);
    assert.deepEqual(representedIds, []);
  });

  test("reordering the sidecars does not change attribution", () => {
    const forward = pairedIdsFor(
      [claimant(CLAIMANT_A), claimant(CLAIMANT_B)],
      [CONTESTED_TOOL_USE_ID]
    );
    const reversed = pairedIdsFor(
      [claimant(CLAIMANT_B), claimant(CLAIMANT_A)],
      [CONTESTED_TOOL_USE_ID]
    );

    assert.deepEqual(reversed, forward);
  });

  test("a same-type sibling delegation cannot inherit a contesting child either", () => {
    const forward = pairedIdsFor(
      [claimant(CLAIMANT_A), claimant(CLAIMANT_B)],
      [CONTESTED_TOOL_USE_ID, SIBLING_TOOL_USE_ID]
    );
    const reversed = pairedIdsFor(
      [claimant(CLAIMANT_B), claimant(CLAIMANT_A)],
      [CONTESTED_TOOL_USE_ID, SIBLING_TOOL_USE_ID]
    );

    assert.deepEqual(forward.pairedIds, [null, null]);
    assert.deepEqual(reversed, forward);
  });
});
