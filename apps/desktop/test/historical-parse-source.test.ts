import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, test } from "vitest";
import { parseHistoricalSource } from "../src/main/collectors/engine/historical-parse-source.js";
import {
  isImportableCollectorSource,
  isImportableSourcePath,
} from "../src/main/collectors/engine/source-admission.js";
import {
  Harness,
  type HarnessCollector,
  HarnessValues,
} from "../src/main/collectors/types.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

afterEach(cleanupTempDirs);

const OUTSIDE_ROOTS_PATTERN = /outside collector roots/;
const UNSUPPORTED_HARNESS_PATTERN = /Unsupported historical collector/;

function collectorWith(over: Partial<HarnessCollector>): HarnessCollector {
  return {
    key: Harness.Claude,
    cacheName: "test",
    watchRoots: () => [],
    watchMatch: () => true,
    listSources: () => [],
    parse: () => Promise.resolve([]),
    ...over,
  };
}

function writeFile(dir: string, name: string, contents = "{}"): string {
  const filePath = path.join(dir, name);
  writeFileSync(filePath, contents, "utf8");
  return filePath;
}

test("isImportableSourcePath accepts a regular file directly under a root", () => {
  const root = makeTempDir("adm-");
  const file = writeFile(root, "transcript.jsonl");
  assert.equal(isImportableSourcePath(file, [root]), true);
});

test("isImportableSourcePath accepts a file nested below a root", () => {
  const root = makeTempDir("adm-");
  mkdirSync(path.join(root, "a", "b"), { recursive: true });
  const file = writeFile(path.join(root, "a", "b"), "transcript.jsonl");
  assert.equal(isImportableSourcePath(file, [root]), true);
});

test("isImportableSourcePath rejects a file outside every root", () => {
  const root = makeTempDir("adm-root-");
  const other = makeTempDir("adm-other-");
  const file = writeFile(other, "transcript.jsonl");
  assert.equal(isImportableSourcePath(file, [root]), false);
});

test("isImportableSourcePath rejects a nonexistent path", () => {
  const root = makeTempDir("adm-");
  assert.equal(
    isImportableSourcePath(path.join(root, "missing.jsonl"), [root]),
    false
  );
});

test("isImportableSourcePath rejects a directory (not a regular file)", () => {
  const root = makeTempDir("adm-");
  const sub = path.join(root, "subdir");
  mkdirSync(sub);
  assert.equal(isImportableSourcePath(sub, [root]), false);
});

test("isImportableSourcePath rejects a symlink even when it targets an in-root file (no symlink escape)", () => {
  const root = makeTempDir("adm-");
  const target = writeFile(root, "target.jsonl");
  const link = path.join(root, "link.jsonl");
  symlinkSync(target, link);
  assert.equal(isImportableSourcePath(link, [root]), false);
});

test("isImportableSourcePath rejects a '..' path that resolves outside the root", () => {
  const parent = makeTempDir("adm-parent-");
  const root = path.join(parent, "root");
  mkdirSync(root);
  const outside = writeFile(parent, "outside.jsonl");
  const traversal = path.join(root, "..", path.basename(outside));
  assert.equal(isImportableSourcePath(traversal, [root]), false);
});

test("isImportableSourcePath accepts a file under any of multiple roots", () => {
  const rootA = makeTempDir("adm-a-");
  const rootB = makeTempDir("adm-b-");
  const file = writeFile(rootB, "transcript.jsonl");
  assert.equal(isImportableSourcePath(file, [rootA, rootB]), true);
});

test("isImportableCollectorSource allows unscoped sources only when explicitly opted in", () => {
  const optedIn = collectorWith({
    watchRoots: () => [],
    allowUnscopedSourceAdmission: true,
  });
  const notOptedIn = collectorWith({ watchRoots: () => [] });
  assert.equal(isImportableCollectorSource(optedIn, "/anywhere.jsonl"), true);
  assert.equal(
    isImportableCollectorSource(notOptedIn, "/anywhere.jsonl"),
    false
  );
});

test("isImportableCollectorSource prefers sourceRoots() over watchRoots()", () => {
  const watchRoot = makeTempDir("adm-watch-");
  const sourceRoot = makeTempDir("adm-source-");
  const collector = collectorWith({
    watchRoots: () => [watchRoot],
    sourceRoots: () => [sourceRoot],
  });
  const underSource = writeFile(sourceRoot, "ok.jsonl");
  const underWatch = writeFile(watchRoot, "nope.jsonl");
  assert.equal(isImportableCollectorSource(collector, underSource), true);
  assert.equal(isImportableCollectorSource(collector, underWatch), false);
});

for (const harness of HarnessValues) {
  test(`parseHistoricalSource rejects an out-of-root source for the ${harness} collector`, async () => {
    const dir = makeTempDir("hps-");
    const file = writeFile(dir, "transcript.jsonl");
    await assert.rejects(
      () => parseHistoricalSource(harness, file),
      OUTSIDE_ROOTS_PATTERN
    );
  });
}

test("parseHistoricalSource rejects a nonexistent source", async () => {
  await assert.rejects(
    () =>
      parseHistoricalSource(Harness.Claude, "/nonexistent/transcript.jsonl"),
    OUTSIDE_ROOTS_PATTERN
  );
});

test("parseHistoricalSource rejects an unknown harness", async () => {
  await assert.rejects(
    () => parseHistoricalSource("bogus" as Harness, "/x.jsonl"),
    UNSUPPORTED_HARNESS_PATTERN
  );
});
