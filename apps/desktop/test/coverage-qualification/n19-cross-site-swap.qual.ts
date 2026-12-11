import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "N19 a cross-site process swap and back",
  row("N19:cross-site-swap"),
  async () => {
    const result = await runFixture({ scenario: "crossSite" });
    expect(allFailures(result.verdict)).toEqual([]);
    const states = documentStates(result);
    expect(states.slice(0, 2)).toEqual(["main:0 replaced", "main:1 replaced"]);
    expect(states).toHaveLength(3);
  }
);
