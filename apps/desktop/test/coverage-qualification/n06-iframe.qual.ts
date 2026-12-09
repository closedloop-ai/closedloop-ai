import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

for (const [id, mode] of [
  ["N6:kept", "kept"],
  ["N6:navigate", "navigate"],
  ["N6:remove", "remove"],
  ["N6:blank", "blank"],
] as const) {
  test(`N6 historical subframe: ${mode}`, row(id), async () => {
    const result = await runFixture({
      scenario: "iframe",
      env: { COVERAGE_QUALIFICATION_FRAME: mode },
    });
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual([
      mode === "blank" ? "main:0 written" : "main:0 subframe_build_script",
    ]);
  });
}
