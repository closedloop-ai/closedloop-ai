import path from "node:path";
import { expect, test } from "@playwright/test";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { row } from "./rows";

const RELOADS = 30;
const MAIN_TAKE_CAP_MS = 2000;

test("N24 thirty retained dead documents", row("N24:retained"), async () => {
  const result = await runFixture({
    scenario: "retained",
    keepRaw: path.join(qualificationDirs().dir, "raw-copies"),
  });
  expect(allFailures(result.verdict)).toEqual([]);
  const states = documentStates(result);
  expect(states.slice(0, RELOADS).every((s) => s.endsWith(" replaced"))).toBe(
    true
  );
  expect([`main:${RELOADS} written`, `main:${RELOADS} take_timeout`]).toContain(
    states[RELOADS]
  );
  const { events, budgetMs } = rawLedger(result.rawCopy);
  const main = result.roles.get("main");
  const issued = events.find((e) => e.ev === "take_issued" && e.wc === main);
  if (issued?.ev !== "take_issued") {
    throw new Error("no take_issued for the main window");
  }
  const lifetimeCommits = events.filter(
    (e) => e.ev === "did_navigate" && e.wc === main && e.pid === issued.pid
  ).length;
  const cap = Math.min(1500 + 60 * (lifetimeCommits - 1), 6000);
  expect(issued.deadDocuments).toBe(lifetimeCommits - 1);
  expect(issued.capMs).toBe(cap);
  expect(cap).toBeGreaterThan(1500);
  expect(budgetMs).toBe(MAIN_TAKE_CAP_MS + cap);
  const take = result.record.status.timings?.takes[0];
  if (states[RELOADS]?.endsWith(" written")) {
    expect(
      (take?.resultMs ?? Number.POSITIVE_INFINITY) - (take?.issuedMs ?? 0)
    ).toBeLessThanOrEqual(cap);
  }
});
