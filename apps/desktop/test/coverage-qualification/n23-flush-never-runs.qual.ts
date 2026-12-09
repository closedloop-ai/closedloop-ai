import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("N23 the flush never runs", row("N23:no-flush"), async () => {
  const result = await runFixture({
    scenario: "noFlush",
    knobs: { skipFlush: true },
  });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual([
    "main:0 flush_not_run",
    "main:1 flush_not_run",
    "second:0 flush_not_run",
  ]);
  expect(result.record.status.main).not.toBe("taken");
  expect(result.record.status.processes?.main).toMatchObject({
    state: "written",
    takeFile: null,
  });
  writeConsumerFixture("n23-flush-never-runs", result, {
    expect: "windows_failed flush_not_run per document; main_not_taken",
  });
});
