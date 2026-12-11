import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

for (const [id, mode] of [
  ["N5:page", "page"],
  ["N5:blank", "blank"],
  ["N15:child-closes", "closes"],
] as const) {
  test(
    `${id} window.open child that keeps its opener: ${mode}`,
    row(id),
    async () => {
      const result = await runFixture({
        scenario: "openChild",
        env: { COVERAGE_QUALIFICATION_OPEN: mode },
      });
      expect(allFailures(result.verdict)).toEqual([]);
      expect(result.record.windows).toEqual([]);
      const states = documentStates(result);
      expect(states).toContain("main:0 shared_process");
      if (mode !== "closes") {
        expect(
          states
            .filter((s) => s.startsWith("child:"))
            .every((s) => s.endsWith(" shared_process"))
        ).toBe(true);
      }
    }
  );
}
