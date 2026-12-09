import assert from "node:assert/strict";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import {
  APP_ENTRY,
  cleanLaunch,
  filesUnder,
  LAUNCH,
  LaunchLog,
  PRELOAD,
  readEntry,
  writeCoverageFile,
  writePreloadOutput,
} from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import { reduceLeftovers } from "./e2e/helpers/desktop-e2e-coverage-finalize.js";
import {
  KEEP_RAW_DIR_ENV,
  KEPT_ENTRIES_DIR,
  KEPT_TEMP_PREFIX,
  KEPT_UNREDUCED_DIR,
  KeptFileState,
  KeptLaunchState,
  keepReducedLaunch,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw.js";
import { sealKeptEvidence } from "./e2e/helpers/desktop-e2e-coverage-keep-raw-seal.js";
import { DocumentLoss } from "./e2e/helpers/desktop-e2e-coverage-ledger.js";
import {
  EVENTS_FILE,
  FLUSH_FILE,
  LOG_END_FILE,
} from "./e2e/helpers/desktop-e2e-coverage-ledger-events.js";
import {
  type LaunchRecord,
  RAW_DIR,
  reduceLaunchDir,
  reduceLaunchInto,
  TESTS_DIR,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const ROOT = path.join(tmpdir(), "checkout-under-test");
const MAIN_JS = pathToFileURL(
  path.join(ROOT, "apps/desktop/dist/main/index.js")
).href;
const SPEC = "nested__sessions.spec.ts";
const GROUP = [SPEC, "t1-r0"] as const;
const LAUNCH_JSON = "launch.json";
const RENDERER_UNREADABLE = /^renderer\/ unreadable: EACCES/;
const TAKE_ONE = "take-1.json";
const RECORD = `${TESTS_DIR}/${SPEC}/t1-r0/${LAUNCH}.json.gz`;
const KEPT_DIR = `${TESTS_DIR}/${SPEC}/t1-r0/${LAUNCH}`;
const dirs: string[] = [];
let savedKeepDir: string | undefined;

beforeEach(() => {
  savedKeepDir = process.env[KEEP_RAW_DIR_ENV];
  Reflect.deleteProperty(process.env, KEEP_RAW_DIR_ENV);
});

afterEach(() => {
  vi.restoreAllMocks();
  if (savedKeepDir === undefined) {
    Reflect.deleteProperty(process.env, KEEP_RAW_DIR_ENV);
  } else {
    process.env[KEEP_RAW_DIR_ENV] = savedKeepDir;
  }
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-keep-raw-"));
  dirs.push(dir);
  return dir;
}

function precommitLaunch(): LaunchLog {
  return new LaunchLog()
    .window(1)
    .ctx(1, 100, 1)
    .nav(1, 100)
    .clear(1, 100)
    .document(1, 100, 4)
    .acked(1, 100)
    .script(1, 100, "10", PRELOAD, 5)
    .script(1, 100, "11", APP_ENTRY, 6);
}

function flushed(log: LaunchLog): LaunchLog {
  return log
    .flushBegin()
    .take(1, 100, [
      ["10", PRELOAD],
      ["11", APP_ENTRY],
    ])
    .flushDone();
}

function rawLaunch(
  coverageDir: string,
  log: LaunchLog,
  group: readonly string[] = GROUP
): string {
  const launchDir = path.join(coverageDir, RAW_DIR, ...group, LAUNCH);
  writePreloadOutput(launchDir, log);
  fs.writeFileSync(
    path.join(launchDir, LAUNCH_JSON),
    JSON.stringify({ launch: LAUNCH, windowsSeen: 1 })
  );
  writeCoverageFile(launchDir, "coverage-4242-1794520000000-0.json", [
    { url: MAIN_JS },
  ]);
  fs.writeFileSync(path.join(launchDir, "renderer", "stray.txt"), "stray");
  return launchDir;
}

function outDir(coverageDir: string, group: readonly string[] = GROUP): string {
  return path.join(coverageDir, TESTS_DIR, ...group);
}

function dirsUnder(root: string): string[] {
  return fs
    .readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) =>
      path
        .relative(root, path.join(entry.parentPath, entry.name))
        .split(path.sep)
        .join("/")
    )
    .sort();
}

function blockRecord(coverageDir: string, group: readonly string[]): void {
  for (const name of [`${LAUNCH}.json.gz`, `${LAUNCH}.late-1.json.gz.tmp`]) {
    fs.mkdirSync(path.join(outDir(coverageDir, group), name), {
      recursive: true,
    });
  }
}

function readRecord(file: string): LaunchRecord {
  return JSON.parse(gunzipSync(fs.readFileSync(file)).toString("utf8"));
}

function keptSources(launchDir: string): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  for (const rel of [
    `renderer/${EVENTS_FILE}`,
    `renderer/${LOG_END_FILE}`,
    `renderer/${TAKE_ONE}`,
    FLUSH_FILE,
    LAUNCH_JSON,
  ]) {
    const file = path.join(launchDir, rel);
    if (fs.existsSync(file)) {
      out.set(rel, fs.readFileSync(file));
    }
  }
  return out;
}

describe("switch off and on: the record does not change", () => {
  for (const [label, log] of [
    ["a written document", () => cleanLaunch()],
    ["a pre-commit loss", () => flushed(precommitLaunch())],
    ["flush_not_run masking a pre-commit loss", () => precommitLaunch()],
  ] as const) {
    test(`${label}: the same record bytes with the switch off and on`, () => {
      const offParent = tempDir();
      const offCoverage = path.join(offParent, "coverage");
      const offRecord = reduceLaunchInto(
        rawLaunch(offCoverage, log()),
        outDir(offCoverage),
        ROOT
      );
      assert.deepEqual(fs.readdirSync(offParent), ["coverage"]);
      assert.deepEqual(filesUnder(offCoverage), [RECORD]);

      const onCoverage = path.join(tempDir(), "coverage");
      const keepDir = path.join(tempDir(), "keep");
      process.env[KEEP_RAW_DIR_ENV] = keepDir;
      const onRecord = reduceLaunchInto(
        rawLaunch(onCoverage, log()),
        outDir(onCoverage),
        ROOT
      );
      assert.deepEqual(
        fs.readFileSync(onRecord),
        fs.readFileSync(offRecord),
        "the record must be byte identical with the switch on"
      );
      assert.deepEqual(filesUnder(onCoverage), [RECORD]);
      assert.equal(readEntry(keepDir, KEPT_DIR).state, KeptLaunchState.Kept);
    });
  }

  test("a blank switch is off: nothing is written anywhere", () => {
    const parent = tempDir();
    const coverage = path.join(parent, "coverage");
    process.env[KEEP_RAW_DIR_ENV] = "";
    reduceLaunchInto(
      rawLaunch(coverage, cleanLaunch()),
      outDir(coverage),
      ROOT
    );
    assert.deepEqual(fs.readdirSync(parent), ["coverage"]);
    assert.deepEqual(filesUnder(coverage), [RECORD]);
  });
});

describe("what is kept", () => {
  test("exactly the judge's renderer-side inputs, byte for byte when nothing in them needs redacting, under the record's own path; never main/ or a stray", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, flushed(precommitLaunch()));
    const sources = keptSources(launchDir);
    assert.equal(sources.size, 5);
    reduceLaunchInto(launchDir, outDir(coverage), ROOT);
    assert.equal(
      fs.existsSync(launchDir),
      false,
      "the raw directory is still deleted"
    );
    const kept = path.join(keepDir, KEPT_DIR);
    assert.deepEqual(filesUnder(kept), [...sources.keys()].sort());
    for (const [rel, bytes] of sources) {
      assert.deepEqual(fs.readFileSync(path.join(kept, rel)), bytes, rel);
    }
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.deepEqual(entry, {
      format: entry.format,
      dir: KEPT_DIR,
      record: RECORD,
      launch: LAUNCH,
      state: KeptLaunchState.Kept,
      files: {
        [FLUSH_FILE]: KeptFileState.Copied,
        [LAUNCH_JSON]: KeptFileState.Copied,
        [`renderer/${EVENTS_FILE}`]: KeptFileState.Copied,
        [`renderer/${LOG_END_FILE}`]: KeptFileState.Copied,
        [`renderer/${TAKE_ONE}`]: KeptFileState.Copied,
      },
    });
  });

  test("the kept directory re-judges to the record's documents; without its flush.json every document would read flush_not_run", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const record = readRecord(
      reduceLaunchInto(
        rawLaunch(coverage, flushed(precommitLaunch())),
        outDir(coverage),
        ROOT
      )
    );
    assert.deepEqual(
      record.status.windowsFailed?.map((row) => row.reason),
      [DocumentLoss.PrecommitUnattributed]
    );
    const kept = path.join(keepDir, KEPT_DIR);
    const rejudged = reduceLaunchDir(kept, ROOT);
    assert.deepEqual(rejudged.status.documents, record.status.documents);
    assert.deepEqual(
      rejudged.status.windowsFailed,
      record.status.windowsFailed
    );
    assert.deepEqual(rejudged.windows, record.windows);

    fs.rmSync(path.join(kept, FLUSH_FILE));
    assert.deepEqual(
      reduceLaunchDir(kept, ROOT).status.windowsFailed?.map(
        (row) => row.reason
      ),
      [DocumentLoss.FlushNotRun]
    );
  });

  test("a file the launch never wrote is absent, not failed, and the launch is still kept", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    reduceLaunchInto(
      rawLaunch(coverage, precommitLaunch()),
      outDir(coverage),
      ROOT
    );
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.equal(entry.state, KeptLaunchState.Kept);
    assert.equal(entry.files[FLUSH_FILE], KeptFileState.Absent);
    assert.equal(entry.files[`renderer/${TAKE_ONE}`], undefined);
    assert.deepEqual(filesUnder(path.join(keepDir, KEPT_DIR)), [
      LAUNCH_JSON,
      `renderer/${EVENTS_FILE}`,
      `renderer/${LOG_END_FILE}`,
    ]);
  });

  test("a late record is kept under its own .late-N key, joined to the same launch", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    reduceLaunchInto(
      rawLaunch(coverage, cleanLaunch()),
      outDir(coverage),
      ROOT
    );
    const late = path.join(coverage, RAW_DIR, ...GROUP, LAUNCH);
    fs.mkdirSync(path.join(late, "main"), { recursive: true });
    writeCoverageFile(late, "coverage-4343-1794520000001-0.json", [
      { url: MAIN_JS },
    ]);
    const lateRecord = reduceLaunchInto(late, outDir(coverage), ROOT);
    assert.equal(path.basename(lateRecord), `${LAUNCH}.late-1.json.gz`);
    const entry = readEntry(keepDir, `${KEPT_DIR}.late-1`);
    assert.equal(
      entry.record,
      `${TESTS_DIR}/${SPEC}/t1-r0/${LAUNCH}.late-1.json.gz`
    );
    assert.equal(entry.launch, LAUNCH);
    assert.equal(entry.state, KeptLaunchState.Kept);
    assert.equal(entry.files[`renderer/${EVENTS_FILE}`], KeptFileState.Absent);
    assert.equal(readEntry(keepDir, KEPT_DIR).state, KeptLaunchState.Kept);
  });

  test("an unattributed launch is kept under its group like any other", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const group = ["_unattributed"];
    reduceLaunchInto(
      rawLaunch(coverage, cleanLaunch(), group),
      outDir(coverage, group),
      ROOT
    );
    const entry = readEntry(keepDir, `${TESTS_DIR}/_unattributed/${LAUNCH}`);
    assert.equal(entry.record, `${TESTS_DIR}/_unattributed/${LAUNCH}.json.gz`);
    assert.equal(entry.state, KeptLaunchState.Kept);
  });
});

describe("a keep failure is contained", () => {
  test("keeping copies: the raw directory is left as it was for the reducer to delete", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, flushed(precommitLaunch()));
    const before = filesUnder(launchDir);
    const sources = keptSources(launchDir);
    const record = path.join(outDir(coverage), `${LAUNCH}.json.gz`);
    keepReducedLaunch(launchDir, record);
    assert.deepEqual(filesUnder(launchDir), before);
    for (const [rel, bytes] of sources) {
      assert.deepEqual(fs.readFileSync(path.join(launchDir, rel)), bytes, rel);
    }
    assert.equal(readEntry(keepDir, KEPT_DIR).state, KeptLaunchState.Kept);
  });

  test("a renderer directory that cannot be read fails the launch's keep and leaves the leg incomplete; only a missing one means no takes", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, flushed(precommitLaunch()));
    const rendererDir = path.join(launchDir, "renderer");
    const readdirSync = fs.readdirSync.bind(fs);
    vi.spyOn(fs, "readdirSync").mockImplementation(((
      target: fs.PathLike,
      options?: unknown
    ) => {
      if (String(target) === rendererDir) {
        throw Object.assign(new Error("EACCES: permission denied"), {
          code: "EACCES",
        });
      }
      return readdirSync(target, options as never);
    }) as typeof fs.readdirSync);
    const record = path.join(outDir(coverage), `${LAUNCH}.json.gz`);
    keepReducedLaunch(launchDir, record);
    vi.restoreAllMocks();
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.equal(entry.state, KeptLaunchState.Failed);
    assert.match(entry.error ?? "", RENDERER_UNREADABLE);
    assert.equal(fs.existsSync(path.join(keepDir, KEPT_DIR)), false);
    const manifestFile = path.join(tempDir(), "manifest.json");
    fs.writeFileSync(
      manifestFile,
      JSON.stringify({ records: [{ path: RECORD }], unreduced: [] })
    );
    const { inventory, sealedDir } = sealKeptEvidence({
      keepDir,
      manifestFile,
      env: {},
    });
    dirs.push(sealedDir);
    assert.equal(inventory.complete, false);
    assert.deepEqual(inventory.reconcile.failed, [KEPT_DIR]);
  });

  test("an error that escapes the copy is caught: the record is written, the raw directory deleted, nothing thrown", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const rmSync = fs.rmSync.bind(fs);
    vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
      if (String(target).includes(KEPT_TEMP_PREFIX)) {
        throw new Error("injected: temporary directory not removed");
      }
      rmSync(target, options);
    });
    const launchDir = rawLaunch(coverage, cleanLaunch());
    const record = reduceLaunchInto(launchDir, outDir(coverage), ROOT);
    assert.equal(record, path.join(outDir(coverage), `${LAUNCH}.json.gz`));
    assert.equal(fs.existsSync(launchDir), false);
    vi.restoreAllMocks();
    assert.deepEqual(reduceLeftovers(coverage, ROOT), {
      reduced: 0,
      unreduced: [],
    });
  });

  test("an unusable keep directory: the record is written, the raw directory deleted, nothing thrown, and finalize reduces nothing twice", () => {
    const coverage = path.join(tempDir(), "coverage");
    const blocker = path.join(tempDir(), "not-a-directory");
    fs.writeFileSync(blocker, "a file where the keep directory should be");
    process.env[KEEP_RAW_DIR_ENV] = blocker;
    const launchDir = rawLaunch(coverage, cleanLaunch());
    const record = reduceLaunchInto(launchDir, outDir(coverage), ROOT);
    assert.equal(record, path.join(outDir(coverage), `${LAUNCH}.json.gz`));
    assert.equal(fs.existsSync(launchDir), false);
    assert.deepEqual(reduceLeftovers(coverage, ROOT), {
      reduced: 0,
      unreduced: [],
    });
    assert.deepEqual(filesUnder(path.join(coverage, TESTS_DIR)), [
      `${SPEC}/t1-r0/${LAUNCH}.json.gz`,
    ]);
  });

  test("a kept file that cannot be copied fails the launch's keep, leaves no partial directory, and still deletes the raw directory", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, cleanLaunch());
    fs.rmSync(path.join(launchDir, "renderer", TAKE_ONE));
    fs.mkdirSync(path.join(launchDir, "renderer", TAKE_ONE));
    reduceLaunchInto(launchDir, outDir(coverage), ROOT);
    assert.equal(fs.existsSync(launchDir), false);
    const entry = readEntry(keepDir, KEPT_DIR);
    assert.equal(entry.state, KeptLaunchState.Failed);
    assert.equal(entry.files[`renderer/${TAKE_ONE}`], KeptFileState.Failed);
    assert.equal(entry.files[`renderer/${EVENTS_FILE}`], KeptFileState.Copied);
    assert.deepEqual(filesUnder(path.join(keepDir, TESTS_DIR)), []);
    assert.deepEqual(
      dirsUnder(keepDir).filter((dir) => dir.includes(KEPT_TEMP_PREFIX)),
      []
    );
  });

  test("an existing kept directory is never overwritten: the keep fails and the directory is untouched", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const existing = path.join(keepDir, KEPT_DIR);
    fs.mkdirSync(existing, { recursive: true });
    fs.writeFileSync(path.join(existing, "marker"), "earlier");
    reduceLaunchInto(
      rawLaunch(coverage, cleanLaunch()),
      outDir(coverage),
      ROOT
    );
    assert.deepEqual(filesUnder(existing), ["marker"]);
    assert.equal(readEntry(keepDir, KEPT_DIR).state, KeptLaunchState.Failed);
    assert.deepEqual(
      dirsUnder(keepDir).filter((dir) => dir.includes(KEPT_TEMP_PREFIX)),
      []
    );
  });

  test("a keep directory the coverage directory could see is refused: nothing is copied and finalize reduces nothing extra", () => {
    for (const keep of [
      "relative-keep-dir-under-test",
      "",
      ".",
      "COVERAGE",
      `COVERAGE${path.sep}${RAW_DIR}${path.sep}keep`,
      `COVERAGE${path.sep}${TESTS_DIR}${path.sep}keep`,
      "COVERAGE-sealed",
      "PARENT",
    ]) {
      const parent = tempDir();
      const coverage = path.join(parent, "coverage");
      process.env[KEEP_RAW_DIR_ENV] = keep
        .replace("COVERAGE", coverage)
        .replace("PARENT", parent);
      reduceLaunchInto(
        rawLaunch(coverage, cleanLaunch()),
        outDir(coverage),
        ROOT
      );
      assert.deepEqual(fs.readdirSync(parent), ["coverage"], keep);
      assert.deepEqual(filesUnder(coverage), [RECORD], keep);
      assert.deepEqual(
        reduceLeftovers(coverage, ROOT),
        { reduced: 0, unreduced: [] },
        keep
      );
      assert.equal(
        fs.existsSync(path.resolve("relative-keep-dir-under-test")),
        false
      );
    }
  });
});

describe("finalize", () => {
  test("a leftover launch is kept through finalize's reduction, and one whose reduction throws is kept under unreduced/", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    rawLaunch(coverage, cleanLaunch());
    const failing = [SPEC, "t4-r0"];
    rawLaunch(coverage, cleanLaunch(), failing);
    blockRecord(coverage, failing);
    const leftovers = reduceLeftovers(coverage, ROOT);
    assert.equal(leftovers.reduced, 1);
    assert.equal(leftovers.unreduced.length, 1);
    assert.equal(readEntry(keepDir, KEPT_DIR).state, KeptLaunchState.Kept);
    assert.equal(
      fs.existsSync(
        path.join(keepDir, KEPT_ENTRIES_DIR, TESTS_DIR, SPEC, "t4-r0")
      ),
      false
    );
    const unreducedKey = `${KEPT_UNREDUCED_DIR}/${SPEC}/t4-r0/${LAUNCH}`;
    const entry = readEntry(keepDir, unreducedKey);
    assert.equal(entry.record, null);
    assert.equal(entry.state, KeptLaunchState.Kept);
    assert.deepEqual(filesUnder(path.join(keepDir, unreducedKey)), [
      FLUSH_FILE,
      LAUNCH_JSON,
      `renderer/${EVENTS_FILE}`,
      `renderer/${LOG_END_FILE}`,
      `renderer/${TAKE_ONE}`,
    ]);
    assert.equal(fs.existsSync(path.join(coverage, RAW_DIR)), false);
  });

  test("off: a launch whose reduction throws is a gap and nothing more", () => {
    const parent = tempDir();
    const coverage = path.join(parent, "coverage");
    const failing = [SPEC, "t4-r0"];
    rawLaunch(coverage, cleanLaunch(), failing);
    blockRecord(coverage, failing);
    assert.equal(reduceLeftovers(coverage, ROOT).unreduced.length, 1);
    assert.deepEqual(fs.readdirSync(parent), ["coverage"]);
  });

  test("an error that escapes the unreduced keep is caught inside finalize's own catch: the gap is recorded and raw/ still removed", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const failing = [SPEC, "t4-r0"];
    rawLaunch(coverage, cleanLaunch(), failing);
    blockRecord(coverage, failing);
    const rmSync = fs.rmSync.bind(fs);
    vi.spyOn(fs, "rmSync").mockImplementation((target, options) => {
      if (String(target).includes(KEPT_TEMP_PREFIX)) {
        throw new Error("injected: temporary directory not removed");
      }
      rmSync(target, options);
    });
    const leftovers = reduceLeftovers(coverage, ROOT);
    assert.equal(leftovers.reduced, 0);
    assert.equal(leftovers.unreduced.length, 1);
    assert.equal(leftovers.unreduced[0]?.testId, "t4");
    assert.equal(fs.existsSync(path.join(coverage, RAW_DIR)), false);
  });
});

describe("a real reduced launch through the whole raw path", () => {
  test("kept and sealed against its manifest: complete", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    reduceLaunchInto(
      rawLaunch(coverage, flushed(precommitLaunch())),
      outDir(coverage),
      ROOT
    );
    const manifestFile = path.join(tempDir(), "manifest.json");
    fs.writeFileSync(
      manifestFile,
      JSON.stringify({ records: [{ path: RECORD }], unreduced: [] })
    );
    const { inventory, sealedDir } = sealKeptEvidence({
      keepDir,
      manifestFile,
      env: {},
    });
    dirs.push(sealedDir);
    assert.equal(inventory.complete, true, JSON.stringify(inventory.reconcile));
  });
});
