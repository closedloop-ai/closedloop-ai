import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("W4 the coverage start is rejected", row("W4:reject-start"), async () => {
  const result = await runFixture({
    scenario: "basic",
    knobs: { rejectStart: true },
  });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual(["main:0 start_failed"]);
  expect(result.record.status.faultKnobs).toEqual({ rejectStart: true });
  writeConsumerFixture("w04-start-failed", result, {
    expect: "windows_failed start_failed; fault_knobs_set",
  });
});
