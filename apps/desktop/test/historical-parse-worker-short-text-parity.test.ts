import assert from "node:assert/strict";
import { MAX_HARNESS_SHORT_TEXT_CHARS } from "@repo/lib/harness/parser-utils";
import { test } from "vitest";
import { HistoricalParseWorkerLimits } from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";

test("the parse-time short-text bound cannot exceed the worker boundary cap", () => {
  assert.ok(
    MAX_HARNESS_SHORT_TEXT_CHARS <=
      HistoricalParseWorkerLimits.maxShortTextLength,
    `parse-time bound ${MAX_HARNESS_SHORT_TEXT_CHARS} exceeds the worker boundary cap ${HistoricalParseWorkerLimits.maxShortTextLength}; a value between the two would pass the parser and then reject its whole source at the .strict() boundary`
  );
});
