import path from "node:path";
import { expect, test } from "@playwright/test";
import type { LedgerEvent } from "../e2e/helpers/desktop-e2e-coverage-ledger-events";
import {
  documentStates,
  type FixtureResult,
  launchFixture,
  runFixture,
} from "./launch";
import { allFailures } from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { type RaceRegistration, repetitions, row } from "./rows";

const INDEX_PAGE = /index\.html/;
const W9_START_DELAY_MS = 2000;

export const W8_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };
export const W9_RACE: RaceRegistration = { passRate: 1, minimumRuns: 10 };

function rawCopies(): string {
  return path.join(qualificationDirs().dir, "raw-copies");
}

function expectReloadBeforeAck(result: FixtureResult): void {
  const own = mainEvents(result);
  const reload = own.filter((e) => e.ev === "start_nav")[1];
  const acked = own.find((e) => e.ev === "acked");
  expect(reload, "the reload's start_nav").toBeDefined();
  expect(acked, "the coverage start's ack").toBeDefined();
  expect(
    reload?.seq ?? Number.POSITIVE_INFINITY,
    `reload start_nav seq ${reload?.seq} before acked seq ${acked?.seq}`
  ).toBeLessThan(acked?.seq ?? Number.NEGATIVE_INFINITY);
}

function mainEvents(result: FixtureResult): LedgerEvent[] {
  const main = result.roles.get("main") ?? -1;
  return rawLedger(result.rawCopy).events.filter(
    (e) => "wc" in e && e.wc === main
  );
}

function expectReloadBeforeAttach(result: FixtureResult): void {
  const own = mainEvents(result);
  const reload = own.filter((e) => e.ev === "start_nav")[1];
  const attached = own.find((e) => e.ev === "attached");
  expect(
    reload?.seq ?? Number.POSITIVE_INFINITY,
    `reload start_nav seq ${reload?.seq} before attached seq ${attached?.seq}`
  ).toBeLessThan(attached?.seq ?? Number.NEGATIVE_INFINITY);
}

for (const rep of repetitions()) {
  test(
    `W8 app-initiated reload on the first commit, repetition ${rep}`,
    row("W8:app-reload", W8_RACE),
    async () => {
      const result = await runFixture({
        scenario: "reloadEarlyApp",
        keepRaw: rawCopies(),
      });
      expectReloadBeforeAck(result);
      expect(allFailures(result.verdict)).toEqual([]);
      const states = documentStates(result);
      expect(states).toHaveLength(2);
      expect(["main:0 commit_without_context", "main:0 replaced"]).toContain(
        states[0]
      );
      expect(states[1]).toBe("main:1 written");
    }
  );

  test(
    `W9 test-initiated reload on the first commit, repetition ${rep}`,
    row("W9:test-reload", W9_RACE),
    async () => {
      const run = await launchFixture({
        scenario: "reloadEarlyTest",
        knobs: { startDelayMs: W9_START_DELAY_MS },
        keepRaw: rawCopies(),
      });
      await run.ready();
      const page = await run.app.firstWindow();
      await page.waitForURL(INDEX_PAGE, { waitUntil: "commit" });
      await page.reload();
      await run.step("waitLoaded", 2);
      await run.step("waitAcked");
      const result = await run.close();
      expectReloadBeforeAck(result);
      expectReloadBeforeAttach(result);
      expect(result.verdict.failures).toEqual([]);
      expect(documentStates(result)).toEqual([
        "main:0 commit_without_context",
        "main:1 written",
      ]);
      const main = result.roles.get("main") ?? -1;
      expect(
        result.record.windows.find((w) => w.window === main && w.document === 1)
          ?.scripts,
        "a late start's take reads empty (M42)"
      ).toEqual([]);
      const second = result.verdict.documents[1];
      expect(
        second !== undefined &&
          second.failures.length > 0 &&
          !second.missVisible,
        `a silent miss in the reloaded document: ${second?.failures.join("; ")}`
      ).toBe(false);
    }
  );
}
