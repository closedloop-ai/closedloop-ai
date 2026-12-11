import { expect, test } from "@playwright/test";
import { runFixture } from "./launch";
import { type RaceRegistration, repetitions, row } from "./rows";

export const N9_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };

for (const rep of repetitions()) {
  test(
    `N9 flush while a reload is pending, repetition ${rep}`,
    row("N9:reload-pending", N9_RACE),
    async () => {
      const result = await runFixture({ scenario: "basic" }, async (run) => {
        await run.step("wcReloadNoWait");
      });
      expect(result.verdict.failures).toEqual([]);
      for (const doc of result.verdict.documents) {
        const silentMiss =
          doc.state === "written" &&
          doc.failures.length > 0 &&
          !doc.missVisible;
        expect(
          silentMiss,
          `${doc.window}:${doc.document} ${doc.failures.join("; ")}`
        ).toBe(false);
      }
    }
  );
}
