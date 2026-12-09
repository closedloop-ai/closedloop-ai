import path from "node:path";
import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { row } from "./rows";

test("N22 a never-loaded window", row("N22:never-loaded"), async () => {
  const result = await runFixture({
    scenario: "neverLoaded",
    keepRaw: path.join(qualificationDirs().dir, "raw-copies"),
  });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual(["main:0 written"]);
  const never = result.roles.get("never-loaded");
  expect(never).toBeDefined();
  const { events } = rawLedger(result.rawCopy);
  expect(events.some((e) => e.ev === "created" && e.wc === never)).toBe(true);
  expect(
    events
      .filter((e) => e.ev === "take_issued")
      .map((e) => ("wc" in e ? e.wc : null))
  ).toEqual([result.roles.get("main")]);
  const timings = result.record.status.timings;
  expect(timings?.flushMs).toBeLessThanOrEqual(timings?.flushBudgetMs ?? 0);
});
