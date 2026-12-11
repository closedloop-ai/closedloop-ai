import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("W5 the debugger detaches mid-test", row("W5:detach"), async () => {
  const result = await runFixture({ scenario: "detach" });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual([
    "main:0 detached",
    "main:1 detached",
  ]);
});
