import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { normalizedSessionSchema } from "../src/main/collectors/engine/historical-parse-worker-session-schema.js";
import { makePopulatedSession } from "./normalized-session-test-utils.js";

describe("ISS-14602: worker result-fact lists have no count limit", () => {
  test("a tool use past the old slug and operation-id limits validates", () => {
    const nestedSlugs = Array.from({ length: 201 }, (_, i) => `ISS-${i + 1}`);
    const shellOperationIds = Array.from(
      { length: 51 },
      (_, i) => `clop_01a14224-9b59-77ba-b518-${String(i).padStart(12, "0")}`
    );
    const candidate = makePopulatedSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: null,
          closedloopResultFacts: { isError: false, nestedSlugs },
          shellOperationIds,
        },
      ],
    });

    const parsed = normalizedSessionSchema.safeParse(candidate);

    assert.equal(parsed.success, true, JSON.stringify(parsed.error?.issues));
    assert.deepEqual(
      parsed.data?.toolUses[0]?.closedloopResultFacts?.nestedSlugs,
      nestedSlugs
    );
    assert.deepEqual(
      parsed.data?.toolUses[0]?.shellOperationIds,
      shellOperationIds
    );
  });

  test("slugs and operation ids past the response row budget keep every tool use", () => {
    const toolUseCount = 300;
    const nestedSlugs = Array.from({ length: 250 }, (_, i) => `ISS-${i + 1}`);
    const shellOperationIds = Array.from(
      { length: 60 },
      (_, i) => `clop_01a14224-9b59-77ba-b518-${String(i).padStart(12, "0")}`
    );
    assert.ok(
      toolUseCount * (nestedSlugs.length + shellOperationIds.length) >
        HistoricalParseWorkerLimits.maxWorkerResponseArrayItems
    );
    const toolUses = Array.from({ length: toolUseCount }, (_, i) => ({
      name: "Bash",
      id: `toolu_${i}`,
      timestamp: null,
      closedloopResultFacts: { isError: false, nestedSlugs },
      shellOperationIds,
    }));

    const response = createHistoricalParseWorkerParsedResponse(
      "result-fact-budget",
      [makePopulatedSession({ toolUses })]
    );

    assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
    if (response.type !== HistoricalParseWorkerResponseType.Parsed) {
      return;
    }
    const [session] = response.sessions;
    assert.equal(session?.payloadClamped, undefined);
    assert.equal(session?.toolUses.length, toolUseCount);
    for (const toolUse of session?.toolUses ?? []) {
      assert.deepEqual(toolUse.closedloopResultFacts?.nestedSlugs, nestedSlugs);
      assert.deepEqual(toolUse.shellOperationIds, shellOperationIds);
    }
  });
});
