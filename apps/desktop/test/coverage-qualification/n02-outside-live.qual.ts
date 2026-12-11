import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

const PRELOAD = "apps/desktop/dist/main/coverage-qualification-preload.cjs";

const VARIANTS = [
  {
    variant: "N2:blank-live",
    scenario: "outsideBlankLive",
    states: ["main:0 replaced", "main:1 written"],
    scripts: [PRELOAD],
    consumer: "other, no loss, no taint",
  },
  {
    variant: "N2:outside-first",
    scenario: "outsideFirst",
    states: ["main:0 written"],
    scripts: [],
    consumer: "entry with no script: windows_empty",
  },
  {
    variant: "N2:outside-script",
    scenario: "outsideScript",
    states: ["main:0 replaced", "main:1 written"],
    scripts: [
      PRELOAD,
      "apps/desktop/dist/renderer/outside-dep.js",
      "apps/desktop/dist/renderer/witness.js",
    ],
    consumer: "unproven, taint",
  },
] as const;

for (const variant of VARIANTS) {
  test(
    `N2 outside document live at flush: ${variant.scenario}`,
    row(variant.variant),
    async () => {
      const result = await runFixture({ scenario: variant.scenario });
      expect(allFailures(result.verdict)).toEqual([]);
      expect(documentStates(result)).toEqual([...variant.states]);
      const live = result.record.windows.at(-1);
      expect(live?.urlAtStart.startsWith("app://renderer/")).toBe(false);
      expect([...new Set(live?.scripts.map((s) => s.path))].sort()).toEqual(
        [...variant.scripts].sort()
      );
      writeConsumerFixture(`n02-${variant.scenario}`, result, {
        expect: variant.consumer,
      });
    }
  );
}
