import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { MAX_EVENT_DATA_BYTES } from "../src/main/database/db-constants.js";
import { sidecarToolEventData } from "../src/main/database/live-hook-sidecar-events.js";

const OVERSIZED_INPUT = {
  file_path: "src/big.ts",
  content: "z".repeat(MAX_EVENT_DATA_BYTES + 10_000),
};

function toolUse(input: unknown) {
  return {
    toolName: "Write",
    toolUseId: "toolu_cap",
    input,
    output: null,
    resultTimestamp: null,
    isError: null,
  };
}

describe("sidecarToolEventData over MAX_EVENT_DATA_BYTES", () => {
  test("keeps the identity keys instead of nuking the whole row", () => {
    const serialized = sidecarToolEventData(toolUse(OVERSIZED_INPUT));

    assert.ok(serialized !== null);
    const data = JSON.parse(serialized) as Record<string, unknown>;
    assert.equal(data.tool_use_id, "toolu_cap");
    assert.equal(data.tool_name, "Write");
    assert.equal(data.truncated, undefined);
  });

  test("drops only the heavy detail, and stays within the cap", () => {
    const serialized = sidecarToolEventData(toolUse(OVERSIZED_INPUT));

    assert.ok(serialized !== null);
    assert.ok(serialized.length <= MAX_EVENT_DATA_BYTES);
    assert.equal(
      (JSON.parse(serialized) as Record<string, unknown>).tool_input,
      undefined
    );
  });

  test("keeps the input when the row fits", () => {
    const small = { file_path: "src/small.ts", content: "ok" };
    const serialized = sidecarToolEventData(toolUse(small));

    assert.ok(serialized !== null);
    assert.deepEqual(
      (JSON.parse(serialized) as Record<string, unknown>).tool_input,
      small
    );
  });
});
