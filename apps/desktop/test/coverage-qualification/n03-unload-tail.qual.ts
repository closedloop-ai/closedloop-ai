import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "N3 unload listeners and a timer at the reload request",
  row("N3:unload-tail"),
  async () => {
    const result = await runFixture({ scenario: "unloadTail" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual([
      "main:0 replaced",
      "main:1 written",
    ]);
    const main = result.roles.get("main");
    const leftovers = result.record.status.droppedLeftovers ?? [];
    expect(
      leftovers.find((l) => l.window === main && l.document === 0)?.scripts
    ).toBeGreaterThan(0);
  }
);
