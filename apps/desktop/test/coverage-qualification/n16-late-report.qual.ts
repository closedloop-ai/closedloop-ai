import path from "node:path";
import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { N16_ORDER_ANNOTATION, n16Failures, n16Order } from "./n16-order";
import { allFailures } from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { type RaceRegistration, repetitions, row } from "./rows";

export const N16_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };

for (const rep of repetitions()) {
  for (const [variant, swap] of [
    ["N16:same-site", "same-site"],
    ["N16:cross-site", "cross-site"],
  ] as const) {
    test(
      `N16 a navigation while the take is pending, ${swap}, repetition ${rep}`,
      row(variant, N16_RACE),
      async () => {
        const result = await runFixture({
          scenario: "navigationDuringTake",
          env: { COVERAGE_QUALIFICATION_SWAP: swap },
          keepRaw: path.join(qualificationDirs().dir, "raw-copies"),
        });
        expect(allFailures(result.verdict)).toEqual([]);
        const states = documentStates(result);
        const leftovers = result.record.status.droppedLeftovers ?? [];
        const main = result.roles.get("main");
        const order = n16Order(rawLedger(result.rawCopy).events, main);
        test.info().annotations.push({
          type: N16_ORDER_ANNOTATION,
          description: order,
        });
        expect(
          n16Failures(order, swap, states, leftovers, main),
          `${order}: ${states.join(", ")}`
        ).toEqual([]);
      }
    );
  }
}
