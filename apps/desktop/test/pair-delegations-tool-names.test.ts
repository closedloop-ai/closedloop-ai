import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { DELEGATION_TOOL_NAMES } from "../src/main/database/subagent-dedup.js";
import { pairDelegationsWithSubagents } from "../src/main/database/subagent-spawn-matching.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

const SESSION_ID = "delegnames";
const TOOL_USE_ID = "toolu_deleg_1";
const CHILD_ID = "agent-child01";
const PARSER_AGENT_ID = `${SESSION_ID}-parser-sub-${CHILD_ID}`;

describe("pairDelegationsWithSubagents selects on DELEGATION_TOOL_NAMES", () => {
  for (const toolName of DELEGATION_TOOL_NAMES) {
    test(`a "${toolName}" delegation is settled from the shared exact claim`, () => {
      const session = makePopulatedSession({
        sessionId: SESSION_ID,
        subagents: [
          {
            id: CHILD_ID,
            name: "delegated work",
            type: "general-purpose",
            task: "delegated work",
            startedAt: "2026-06-07T10:00:30.000Z",
            endedAt: "2026-06-07T10:00:40.000Z",
            metadata: { spawnedByToolUseId: TOOL_USE_ID },
          },
        ],
        toolUses: [
          {
            name: toolName,
            timestamp: "2026-06-07T10:00:30.000Z",
            id: TOOL_USE_ID,
            input: { prompt: "work", subagent_type: "general-purpose" },
            resultTimestamp: "2026-06-07T10:00:40.000Z",
          },
        ],
      });

      const { pairs, representedSubagentIds } = pairDelegationsWithSubagents(
        session,
        new Map([[CHILD_ID, PARSER_AGENT_ID]])
      );

      assert.deepEqual(
        pairs.map((pair) => ({
          index: pair.index,
          name: pair.toolUse.name,
          parserSubagentId: pair.parserSubagent?.id ?? null,
        })),
        [{ index: 0, name: toolName, parserSubagentId: CHILD_ID }]
      );
      assert.deepEqual([...representedSubagentIds], [CHILD_ID]);
    });
  }
});
