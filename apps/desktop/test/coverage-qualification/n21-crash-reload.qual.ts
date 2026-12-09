import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test("N21 crash, then reload", row("N21:crash-reload"), async () => {
  const result = await runFixture({ scenario: "crashReload" });
  expect(allFailures(result.verdict)).toEqual([]);
  const states = documentStates(result);
  expect(states[0]).toBe("main:0 crashed");
  expect(states).toHaveLength(2);
  expect(states.join(" ")).not.toContain("precommit_unattributed");
  const leftovers = result.record.status.droppedLeftovers ?? [];
  expect(leftovers.every((l) => l.document === 0)).toBe(true);
});
