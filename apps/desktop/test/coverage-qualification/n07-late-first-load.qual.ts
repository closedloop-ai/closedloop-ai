import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "N7 a window created well before its first load",
  row("N7:late-first-load"),
  async () => {
    const result = await runFixture({ scenario: "lateFirstLoad" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
  }
);
