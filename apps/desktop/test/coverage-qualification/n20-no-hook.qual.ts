import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@playwright/test";
import { COVERAGE_MAIN_PRELOAD } from "../e2e/helpers/desktop-e2e-coverage";
import { runFixture } from "./launch";
import { allFailures, isInstrumentScriptUrl } from "./oracle";
import { listFiles, qualificationDirs } from "./qualification-env";
import { row } from "./rows";
import { isNote, isStart } from "./witness";

const RAW_COVERAGE_FILE = /^(main\/coverage-.*|renderer\/take-\d+)\.json$/;

function urlsIn(file: string): string[] {
  const data = JSON.parse(fs.readFileSync(file, "utf8")) as {
    result?: { url?: string }[];
  };
  return (data.result ?? []).map((s) => s.url ?? "");
}

test("N20 no hook in any process", row("N20:no-hook"), async () => {
  const keepRaw = path.join(qualificationDirs().dir, "raw-copies");
  const result = await runFixture({ scenario: "processes", keepRaw });
  expect(allFailures(result.verdict)).toEqual([]);
  expect(result.witnesses.find(isStart)?.nodeOptions).toBeNull();
  const notes = result.witnesses.filter(isNote);
  expect(notes.map((n) => n.what).sort()).toEqual([
    "cli",
    "main_worker",
    "utility_exit-race",
    "utility_killed",
  ]);
  for (const note of notes) {
    expect(note.nodeOptions ?? null, note.what).toBeNull();
    expect(note.nestedNodeOptions ?? null, note.what).toBeNull();
    if (note.stdout !== undefined) {
      expect(JSON.parse(note.stdout), note.what).toEqual({ nodeOptions: null });
    }
  }
  const mainPid = result.witnesses.find(isStart)?.pid;
  expect(mainPid, "the start witness's pid").toBeDefined();
  const raw = result.rawCopy ?? "";
  const coverageFiles = listFiles(raw).filter((f) => RAW_COVERAGE_FILE.test(f));
  const isMainFile = (f: string) => f.startsWith(`main/coverage-${mainPid}-`);
  const holdsInstrument = (f: string) =>
    urlsIn(path.join(raw, f)).some(isInstrumentScriptUrl);
  expect(
    isInstrumentScriptUrl(pathToFileURL(COVERAGE_MAIN_PRELOAD).href),
    "the preload's own file URL"
  ).toBe(true);
  expect(
    coverageFiles.filter(isMainFile).some(holdsInstrument),
    "main's own files hold the coverage preload"
  ).toBe(true);
  const files = coverageFiles.filter((f) => !isMainFile(f));
  expect(files.some((f) => f.startsWith("renderer/"))).toBe(true);
  expect(
    files.filter((f) => f.startsWith("main/")).length,
    "the CLI's and the other processes' files"
  ).toBeGreaterThan(1);
  const holding = files.filter(holdsInstrument);
  expect(holding).toEqual([]);
});
