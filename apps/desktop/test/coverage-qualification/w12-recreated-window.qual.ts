import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("W12 a recreated window", row("W12:recreated"), async () => {
  const result = await runFixture({ scenario: "recreate" });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual([
    "main:0 closed_before_app",
    "recreated:0 written",
  ]);
});
