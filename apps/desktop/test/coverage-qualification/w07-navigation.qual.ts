import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { row } from "./rows";

for (const [id, scenario] of [
  ["W7:load-url", "navLoadUrl"],
  ["W7:location-assign", "navAssign"],
] as const) {
  test(
    `W7 navigation by ${scenario === "navLoadUrl" ? "loadURL" : "location.assign"}`,
    row(id),
    async () => {
      const result = await runFixture({ scenario });
      expect(allFailures(result.verdict)).toEqual([]);
      expect(documentStates(result)).toEqual([
        "main:0 replaced",
        "main:1 written",
      ]);
    }
  );
}
