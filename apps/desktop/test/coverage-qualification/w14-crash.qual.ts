import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("W14 a renderer crash", row("W14:crash"), async () => {
  const result = await runFixture({ scenario: "crash" });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual(["main:0 crashed"]);
});
