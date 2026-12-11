import path from "node:path";
import { expect, test } from "@playwright/test";
import type { LaunchRecord } from "../e2e/helpers/desktop-e2e-coverage-reduce";
import { documentStates, runFixture } from "./launch";
import {
  allFailures,
  functionCount,
  RENDERER_PREFIX,
  witnessedFunctions,
} from "./oracle";
import { qualificationDirs } from "./qualification-env";
import { rawLedger } from "./raw-log";
import { row } from "./rows";
import { isRendererWitness, type WitnessEntry } from "./witness";

const EARLY = `${RENDERER_PREFIX}early.js`;

test("W6 windows closed before the app", row("W6:early-close"), async () => {
  const result = await runFixture({ scenario: "earlyClose" });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(documentStates(result)).toEqual([
    "main:0 written",
    "app-pattern:0 closed_before_app",
    "plain-close:0 closed_before_app",
  ]);
  expect(result.record.windows.map((w) => w.window)).toEqual([
    result.roles.get("main"),
  ]);
});

test(
  "W6 close prevented, the window survives to the flush and is written whole",
  row("W6:close-survives"),
  async () => {
    const result = await runFixture({
      scenario: "closeSurvives",
      keepRaw: path.join(qualificationDirs().dir, "raw-copies"),
    });
    expect(result.witnesses.some((e) => e.k === "close_prevented")).toBe(true);
    const main = result.roles.get("main") ?? -1;
    const { events } = rawLedger(result.rawCopy);
    const own = events.filter((e) => "wc" in e && e.wc === main);
    expect(own.map((e) => e.ev)).toContain("close");
    expect(own.filter((e) => e.ev === "take_issued")).toHaveLength(1);
    expect(
      own.findIndex((e) => e.ev === "close"),
      "the close came before the flush take"
    ).toBeLessThan(own.findIndex((e) => e.ev === "take_issued"));
    expect(allFailures(result.verdict)).toEqual([]);
    expect(documentStates(result)).toEqual(["main:0 written"]);
    for (const name of ["beforeAbort", "afterAbort"]) {
      expect(witnessed(result.witnesses, main, name), name).toBe(1);
      expect(
        entryCount(result.record, result.sources, main, name),
        `${name} in the written entry`
      ).toBe(1);
    }
  }
);

function witnessed(witnesses: WitnessEntry[], wc: number, name: string) {
  return witnesses.filter(
    (e) => isRendererWitness(e) && e.wc === wc && e.name === name
  ).length;
}

function entryCount(
  record: LaunchRecord,
  sources: ReadonlyMap<string, string>,
  wc: number,
  name: string
): number {
  const source = sources.get(EARLY) ?? "";
  const declared = witnessedFunctions(source).find((f) => f.name === name);
  const script = record.windows
    .find((w) => w.window === wc && w.document === 0)
    ?.scripts.find((s) => s.path === EARLY);
  return declared && script
    ? functionCount(script, declared.offset, source.length)
    : -1;
}
