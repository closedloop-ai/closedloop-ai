import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";
import { afterEach, beforeEach, describe, test } from "vitest";
import { filesUnder } from "./desktop-e2e-coverage-ledger.test-fixtures.js";
import { SEALED_SUFFIX } from "./e2e/helpers/desktop-e2e-coverage-finalize.js";
import {
  KEEP_RAW_DIR_ENV,
  KEPT_INVENTORY_FILE,
  KEPT_TEMP_PREFIX,
  keepReducedLaunch,
  keepUnreducedLaunch,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw.js";
import {
  type KeptInventory,
  sealKeptEvidence,
} from "./e2e/helpers/desktop-e2e-coverage-keep-raw-seal.js";
import {
  CHECKOUT_ROOT,
  KEEP_RAW_SEAL_COMMAND,
  RAW_DIR,
  TESTS_DIR,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const SPEC = "a.spec.ts";
const CLI_TIMEOUT_MS = 60_000;
const COMPLETE_TRUE = /^complete=true$/m;
const SEALED_LINE = /^sealed_dir=(.+)$/m;
const STRAY = `${TESTS_DIR}/${SPEC}/t1-r0/L1/renderer/stray.txt`;
const STRAY_REFUSED_LINE =
  /^::error::raw renderer evidence refused: unexpected files in the sealed evidence: tests\/a\.spec\.ts\/t1-r0\/L1\/renderer\/stray\.txt\. Nothing was uploaded and the sealed raw evidence directory was deleted\.$/m;
const RENDERER = `${TESTS_DIR}/${SPEC}/t1-r0/L1/renderer`;
const IS_ROOT = process.getuid?.() === 0;
const dirs: string[] = [];
const locked: string[] = [];
let savedKeepDir: string | undefined;

beforeEach(() => {
  savedKeepDir = process.env[KEEP_RAW_DIR_ENV];
});

afterEach(() => {
  if (savedKeepDir === undefined) {
    Reflect.deleteProperty(process.env, KEEP_RAW_DIR_ENV);
  } else {
    process.env[KEEP_RAW_DIR_ENV] = savedKeepDir;
  }
  for (const dir of locked.splice(0)) {
    if (fs.existsSync(dir)) {
      fs.chmodSync(dir, 0o700);
    }
  }
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "coverage-keep-raw-seal-"));
  dirs.push(dir);
  return dir;
}

function write(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function rawLaunch(coverage: string, testKey: string, launch: string): string {
  const launchDir = path.join(coverage, RAW_DIR, SPEC, testKey, launch);
  write(path.join(launchDir, "renderer", "events.jsonl"), '{"ev":"x"}\n');
  write(path.join(launchDir, "renderer", "log-end.json"), "{}");
  write(path.join(launchDir, "renderer", "take-1.json"), "{}");
  write(path.join(launchDir, "flush.json"), "{}");
  write(path.join(launchDir, "launch.json"), "{}");
  write(path.join(launchDir, "main", "coverage-1-2-0.json"), "{}");
  return launchDir;
}

function keptLeg(launches: readonly [string, string][]): {
  keepDir: string;
  manifestFile: string;
} {
  const coverage = path.join(tempDir(), "coverage");
  const keepDir = path.join(tempDir(), "keep");
  process.env[KEEP_RAW_DIR_ENV] = keepDir;
  const records: { path: string }[] = [];
  for (const [testKey, launch] of launches) {
    const launchDir = rawLaunch(coverage, testKey, launch);
    const record = path.join(
      coverage,
      TESTS_DIR,
      SPEC,
      testKey,
      `${launch}.json.gz`
    );
    write(record, gzipSync("{}"));
    keepReducedLaunch(launchDir, record);
    records.push({ path: `${TESTS_DIR}/${SPEC}/${testKey}/${launch}.json.gz` });
  }
  const manifestFile = path.join(tempDir(), "manifest.json");
  write(
    manifestFile,
    JSON.stringify({
      sha: "abc",
      runId: "4242",
      runAttempt: "1",
      leg: "1/2",
      records,
      unreduced: [],
    })
  );
  return { keepDir, manifestFile };
}

function seal(
  keepDir: string,
  manifestFile: string | null
): {
  inventory: KeptInventory;
  sealedDir: string;
  refused: string[];
} {
  const sealed = sealKeptEvidence({ keepDir, manifestFile, env: {} });
  dirs.push(sealed.sealedDir);
  return sealed;
}

describe("the seal", () => {
  test("every manifest record kept: the sealed directory holds the kept files and the inventory, complete", () => {
    const { keepDir, manifestFile } = keptLeg([
      ["t1-r0", "L1"],
      ["t2-r1", "L2"],
    ]);
    const { inventory, sealedDir } = seal(keepDir, manifestFile);
    assert.equal(sealedDir, `${keepDir}${SEALED_SUFFIX}`);
    assert.equal(inventory.complete, true, JSON.stringify(inventory.reconcile));
    assert.deepEqual(
      inventory.launches.map((entry) => entry.record),
      [
        `${TESTS_DIR}/${SPEC}/t1-r0/L1.json.gz`,
        `${TESTS_DIR}/${SPEC}/t2-r1/L2.json.gz`,
      ]
    );
    assert.equal(inventory.manifest?.records, 2);
    const files = filesUnder(sealedDir);
    assert.ok(files.includes(KEPT_INVENTORY_FILE));
    assert.ok(
      files.includes(`${TESTS_DIR}/${SPEC}/t1-r0/L1/renderer/take-1.json`)
    );
    assert.equal(
      files.some((file) => file.includes("/main/")),
      false,
      "main/ is never kept"
    );
    assert.deepEqual(
      JSON.parse(
        fs.readFileSync(path.join(sealedDir, KEPT_INVENTORY_FILE), "utf8")
      ),
      inventory
    );
  });

  test("a record with no kept entry, a failed copy, a half-done copy or an unread manifest makes the leg incomplete", () => {
    const missing = keptLeg([["t1-r0", "L1"]]);
    const extra = path.join(tempDir(), "manifest.json");
    write(
      extra,
      JSON.stringify({
        records: [
          { path: `${TESTS_DIR}/${SPEC}/t1-r0/L1.json.gz` },
          { path: `${TESTS_DIR}/${SPEC}/t9-r0/L9.json.gz` },
        ],
        unreduced: [],
      })
    );
    const first = seal(missing.keepDir, extra).inventory;
    assert.equal(first.complete, false);
    assert.deepEqual(first.reconcile.missing, [
      `${TESTS_DIR}/${SPEC}/t9-r0/L9.json.gz`,
    ]);

    const half = keptLeg([["t1-r0", "L1"]]);
    fs.mkdirSync(
      path.join(
        half.keepDir,
        TESTS_DIR,
        SPEC,
        "t1-r0",
        `${KEPT_TEMP_PREFIX}L2-1-ab`
      ),
      { recursive: true }
    );
    const second = seal(half.keepDir, half.manifestFile);
    assert.equal(second.inventory.complete, false);
    assert.equal(second.inventory.reconcile.staleTemps, 1);
    assert.equal(
      filesUnder(second.sealedDir).some((file) =>
        file.includes(KEPT_TEMP_PREFIX)
      ),
      false
    );

    const unread = keptLeg([["t1-r0", "L1"]]);
    const third = seal(
      unread.keepDir,
      path.join(tempDir(), "absent.json")
    ).inventory;
    assert.equal(third.complete, false);
    assert.equal(third.manifest, null);

    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, "t2-r0", "L2");
    const failedKey = `${TESTS_DIR}/${SPEC}/t2-r0/L2`;
    fs.mkdirSync(path.join(keepDir, ...failedKey.split("/")), {
      recursive: true,
    });
    const record = path.join(coverage, `${failedKey}.json.gz`);
    write(record, gzipSync("{}"));
    keepReducedLaunch(launchDir, record);
    const manifestFile = path.join(tempDir(), "manifest.json");
    write(
      manifestFile,
      JSON.stringify({
        records: [{ path: `${failedKey}.json.gz` }],
        unreduced: [],
      })
    );
    const fourth = seal(keepDir, manifestFile).inventory;
    assert.equal(fourth.complete, false);
    assert.deepEqual(fourth.reconcile.failed, [failedKey]);
    assert.deepEqual(fourth.reconcile.missing, []);
  });

  test("an unreduced gap is complete only with its kept copy", () => {
    const coverage = path.join(tempDir(), "coverage");
    const keepDir = path.join(tempDir(), "keep");
    process.env[KEEP_RAW_DIR_ENV] = keepDir;
    const launchDir = rawLaunch(coverage, "t4-r0", "L6");
    keepUnreducedLaunch(launchDir, path.join(coverage, RAW_DIR));
    const manifestFile = path.join(tempDir(), "manifest.json");
    write(
      manifestFile,
      JSON.stringify({ records: [], unreduced: [{ testId: "t4" }] })
    );
    const { inventory, sealedDir } = seal(keepDir, manifestFile);
    assert.equal(inventory.complete, true, JSON.stringify(inventory.reconcile));
    assert.equal(inventory.reconcile.unreducedKept, 1);
    assert.ok(
      filesUnder(sealedDir).includes(`unreduced/${SPEC}/t4-r0/L6/flush.json`)
    );
  });
});

describe("the seal's allowlist of kept members", () => {
  test("a clean keep directory is refused nothing", () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    const { refused, sealedDir } = seal(keepDir, manifestFile);
    assert.deepEqual(refused, []);
    assert.ok(fs.existsSync(sealedDir));
  });

  test.each([
    `${TESTS_DIR}/${SPEC}/t1-r0/L1/main/coverage-1-2-0.json`,
    STRAY,
    `${TESTS_DIR}/${SPEC}/t1-r0/L1.json.gz`,
    `${TESTS_DIR}/${SPEC}/t1-r0/entries/x.json`,
    "manifest.json",
    KEPT_INVENTORY_FILE,
  ])(
    "%s in the keep directory is refused and the sealed directory deleted",
    (extra) => {
      const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
      write(path.join(keepDir, extra), "{}");
      const { refused, sealedDir } = seal(keepDir, manifestFile);
      assert.deepEqual(refused, [extra]);
      assert.equal(fs.existsSync(sealedDir), false);
    }
  );

  test("a symlink to a file is refused, never followed, and the sealed directory deleted", () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    const target = path.join(tempDir(), "unredacted.txt");
    write(target, "secret");
    fs.symlinkSync(target, path.join(keepDir, STRAY));
    const { refused, sealedDir } = seal(keepDir, manifestFile);
    assert.deepEqual(refused, [STRAY]);
    assert.equal(fs.existsSync(sealedDir), false);
    assert.equal(fs.readFileSync(target, "utf8"), "secret");
  });

  test("a symlink to a directory is refused, never walked, and the sealed directory deleted", () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    const target = tempDir();
    write(path.join(target, "take-1.json"), "secret");
    fs.symlinkSync(target, path.join(keepDir, RENDERER, "linked"));
    const { refused, sealedDir } = seal(keepDir, manifestFile);
    assert.deepEqual(refused, [`${RENDERER}/linked`]);
    assert.equal(fs.existsSync(sealedDir), false);
    assert.equal(
      fs.readFileSync(path.join(target, "take-1.json"), "utf8"),
      "secret"
    );
  });

  test("an unreadable directory is refused and the sealed directory deleted", {
    skip: IS_ROOT,
  }, () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    const lockedDir = `${RENDERER}/locked`;
    write(path.join(keepDir, lockedDir, "take-2.json"), "{}");
    const sealedDir = `${keepDir}${SEALED_SUFFIX}`;
    locked.push(path.join(keepDir, lockedDir), path.join(sealedDir, lockedDir));
    fs.chmodSync(path.join(keepDir, lockedDir), 0o000);
    const sealed = seal(keepDir, manifestFile);
    assert.deepEqual(sealed.refused, [lockedDir]);
    assert.equal(fs.existsSync(sealedDir), false);
  });
});

function runCommand(
  command: string,
  env: Record<string, string>
): { status: number | null; stdout: string } {
  const [bin, ...args] = command.split(" ");
  if (!bin) {
    throw new Error("the workflow command is empty");
  }
  const result = spawnSync(bin, args, {
    cwd: CHECKOUT_ROOT,
    encoding: "utf8",
    timeout: CLI_TIMEOUT_MS,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
  });
  if (result.error) {
    throw result.error;
  }
  return { status: result.status, stdout: `${result.stdout}${result.stderr}` };
}

describe("the workflow commands", () => {
  test("seal: writes sealed_dir and complete=true", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    dirs.push(`${keepDir}${SEALED_SUFFIX}`);
    const sealOutput = path.join(tempDir(), "github-output");
    write(sealOutput, "");
    const sealed = runCommand(KEEP_RAW_SEAL_COMMAND, {
      [KEEP_RAW_DIR_ENV]: keepDir,
      COVERAGE_MANIFEST: manifestFile,
      GITHUB_OUTPUT: sealOutput,
    });
    assert.equal(sealed.status, 0, sealed.stdout);
    const written = fs.readFileSync(sealOutput, "utf8");
    assert.match(written, COMPLETE_TRUE);
    assert.equal(SEALED_LINE.exec(written)?.[1], `${keepDir}${SEALED_SUFFIX}`);
  });

  test("a stray file exits 1, deletes the sealed directory and writes no output", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    const { keepDir, manifestFile } = keptLeg([["t1-r0", "L1"]]);
    dirs.push(`${keepDir}${SEALED_SUFFIX}`);
    write(path.join(keepDir, STRAY), "{}");
    const output = path.join(tempDir(), "github-output");
    write(output, "");
    const result = runCommand(KEEP_RAW_SEAL_COMMAND, {
      [KEEP_RAW_DIR_ENV]: keepDir,
      COVERAGE_MANIFEST: manifestFile,
      GITHUB_OUTPUT: output,
    });
    assert.equal(result.status, 1, result.stdout);
    assert.equal(fs.existsSync(`${keepDir}${SEALED_SUFFIX}`), false);
    assert.equal(fs.readFileSync(output, "utf8"), "");
    assert.match(result.stdout, STRAY_REFUSED_LINE);
  });

  test("an unset keep directory exits 1 and seals nothing", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    const result = runCommand(KEEP_RAW_SEAL_COMMAND, {});
    assert.equal(result.status, 1);
  });
});
