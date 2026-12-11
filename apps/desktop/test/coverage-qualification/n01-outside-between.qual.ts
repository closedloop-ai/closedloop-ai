import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "N1 about:blank between two app documents",
  row("N1:outside-between"),
  async () => {
    const result = await runFixture({ scenario: "outsideBetween" });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual([
      "main:0 replaced",
      "main:1 replaced",
      "main:2 replaced",
      "main:3 written",
    ]);
  }
);
