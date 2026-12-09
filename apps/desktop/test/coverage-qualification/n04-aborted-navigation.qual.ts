import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "N4 an aborted navigation, then more execution",
  row("N4:aborted-navigation"),
  async () => {
    const result = await runFixture({ scenario: "abortedNavigation" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(result.witnesses.some((e) => e.k === "navigation_denied")).toBe(
      true
    );
    expect(
      result.witnesses.some((e) => e.k === "w" && e.name === "afterAbort")
    ).toBe(true);
  }
);
