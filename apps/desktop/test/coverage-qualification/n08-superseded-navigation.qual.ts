import path from "node:path";
import { expect, test } from "@playwright/test";
import type { LedgerEvent } from "../e2e/helpers/desktop-e2e-coverage-ledger-events";
import { documentStates, runFixture } from "./launch";
import { allFailures } from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { row } from "./rows";

export function precommitInFirstLifetime(
  events: readonly LedgerEvent[],
  wc: number
): boolean {
  const firstNav = events.findIndex(
    (e) => e.ev === "did_navigate" && e.wc === wc
  );
  const nav = events[firstNav];
  if (nav?.ev !== "did_navigate") {
    return false;
  }
  const contexts = events.filter((e) => e.ev === "ctx_created" && e.wc === wc);
  const firstDefault = contexts.find(
    (e) => e.ev === "ctx_created" && e.isDefault
  );
  const mainFrame =
    firstDefault?.ev === "ctx_created" ? firstDefault.frameId : null;
  return events
    .slice(0, firstNav)
    .some(
      (e) =>
        e.ev === "ctx_created" &&
        e.wc === wc &&
        e.pid === nav.pid &&
        e.frameId === mainFrame
    );
}

test(
  "N8 a navigation superseded by another",
  row("N8:superseded"),
  async () => {
    const result = await runFixture({
      scenario: "supersededNavigation",
      keepRaw: path.join(qualificationDirs().dir, "raw-copies"),
    });
    expect(allFailures(result.verdict)).toEqual([]);
    const main = result.roles.get("main") ?? -1;
    const precommit = precommitInFirstLifetime(
      rawLedger(result.rawCopy).events,
      main
    );
    const states = documentStates(result);
    const expected = states.map((_, k) => {
      if (k === 0 && precommit) {
        return "main:0 precommit_unattributed";
      }
      return `main:${k} ${k === states.length - 1 ? "written" : "replaced"}`;
    });
    expect(
      states,
      `pre-commit interval in the first lifetime: ${precommit}`
    ).toEqual(expected);
    expect(result.record.windows.length).toBe(
      precommit && states.length === 1 ? 0 : 1
    );
  }
);
