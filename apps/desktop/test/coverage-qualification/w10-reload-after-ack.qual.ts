import { expect, test } from "@playwright/test";
import { documentStates, type FixtureRun, runFixture } from "./launch";
import { allFailures } from "./oracle";
import {
  type RaceRegistration,
  repetitions,
  row,
  type VariantId,
} from "./rows";

export const W10_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };
export const W11_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };

const VARIANTS: {
  name: string;
  id: "W10" | "W11";
  variant: VariantId;
  reload: (run: FixtureRun) => Promise<unknown>;
}[] = [
  {
    name: "webContents.reload()",
    variant: "W10:webcontents-reload",
    id: "W10",
    reload: (run) => run.step("wcReload"),
  },
  {
    name: "location.reload()",
    variant: "W10:location-reload",
    id: "W10",
    reload: (run) => run.step("locationReload"),
  },
  {
    name: "page.reload()",
    variant: "W11:page-reload",
    id: "W11",
    reload: async (run) => {
      await (await run.app.firstWindow()).reload();
      await run.step("waitLoaded", 2);
    },
  },
  {
    name: "same-path page.goto",
    variant: "W11:page-goto",
    id: "W11",
    reload: async (run) => {
      await (await run.app.firstWindow()).goto("app://renderer/index.html");
      await run.step("waitLoaded", 2);
    },
  },
];

for (const rep of repetitions()) {
  for (const variant of VARIANTS) {
    const rate = variant.id === "W10" ? W10_RACE : W11_RACE;
    test(
      `${variant.id} ${variant.name} after the ack, repetition ${rep}`,
      row(variant.variant, rate),
      async () => {
        const result = await runFixture({ scenario: "basic" }, async (run) => {
          await variant.reload(run);
        });
        expect(allFailures(result.verdict)).toEqual([]);
        expect(documentStates(result)).toEqual([
          "main:0 replaced",
          "main:1 written",
        ]);
      }
    );
  }
}
