import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

test(
  "W3 an earlier preload attaches first",
  row("W3:attach-first"),
  async () => {
    const result = await runFixture({
      scenario: "basic",
      preloads: ["attach-first.cjs"],
    });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 attach_failed"]);
    expect(result.record.windows).toEqual([]);
  }
);
