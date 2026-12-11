import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterEach, describe, test } from "vitest";
import {
  buildManifest,
  COVERAGE_MANIFEST_FORMAT,
  DIST_ARCHIVE,
  distDigest,
  type FinalizeInputs,
  finalizeCoverage,
  indexRecords,
  type LeftoverReduction,
  MANIFEST_FILE,
  reduceLeftovers,
  SEALED_SUFFIX,
  testOutcomes,
} from "./e2e/helpers/desktop-e2e-coverage-finalize.js";
import {
  CHECKOUT_ROOT,
  COVERAGE_INCOMPLETE_DIR,
  DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
  FINALIZE_COMMAND,
} from "./e2e/helpers/desktop-e2e-coverage-reduce.js";

const SEMVER = /^\d+\.\d+\.\d+/;
const PACKED_MAP = /apps\/desktop\/dist\/main\/index\.js\.map/;
const TRAILING_SLASH = /\/$/;
const NUL_TAIL = /\0.*$/s;
const PAX_PATH = /^\d+ path=(.*)$/m;
const FINALIZE_SUMMARY = /^desktop e2e coverage: \d+ records .*complete true/m;
const COMPLETE_FALSE = /^complete=false$/m;
const CLI_TIMEOUT_MS = 60_000;
const NONE_LEFT: LeftoverReduction = { reduced: 0, unreduced: [] };

const SPEC = "nested__sessions.spec.ts";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "desktop-e2e-coverage-"));
  dirs.push(dir);
  return dir;
}

function write(file: string, content: string | Buffer): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function checkout(): string {
  const root = tempDir();
  write(path.join(root, "apps/desktop/dist/main/index.js"), "main();\n");
  write(path.join(root, "apps/desktop/dist/main/index.js.map"), "{}");
  write(
    path.join(root, "apps/desktop/dist/renderer/index.html"),
    "<html></html>"
  );
  return root;
}

function tarMembers(archive: string): string[] {
  const data = gunzipSync(fs.readFileSync(archive));
  const text = (start: number, length: number) =>
    data
      .subarray(start, start + length)
      .toString("utf8")
      .replace(NUL_TAIL, "");
  const names: string[] = [];
  let longName: string | null = null;
  for (let at = 0; at + 512 <= data.length; ) {
    const name = text(at, 100);
    if (name === "") {
      break;
    }
    const size = Number.parseInt(text(at + 124, 12).trim() || "0", 8);
    const type = text(at + 156, 1);
    const prefix = text(at + 345, 155);
    const body = data.subarray(at + 512, at + 512 + size).toString("utf8");
    at += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") {
      longName = PAX_PATH.exec(body)?.[1] ?? longName;
    } else if (type === "L") {
      longName = body.replace(NUL_TAIL, "");
    } else if (type !== "g") {
      const full = longName ?? (prefix ? `${prefix}/${name}` : name);
      names.push(full.replace(TRAILING_SLASH, ""));
      longName = null;
    }
  }
  return names;
}

function report(): unknown {
  return {
    suites: [
      {
        specs: [],
        suites: [
          {
            specs: [
              {
                id: "t1",
                file: "nested/sessions.spec.ts",
                title: "lists rows",
                tests: [
                  {
                    results: [
                      { retry: 0, status: "failed" },
                      { retry: 1, status: "passed" },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
}

function inputs(
  root: string,
  coverageDir: string,
  env: NodeJS.ProcessEnv
): FinalizeInputs {
  const resultsJson = path.join(root, "results.json");
  write(resultsJson, JSON.stringify(report()));
  return {
    coverageDir,
    checkoutRoot: root,
    env,
    sha: "1111111111111111111111111111111111111111",
    now: new Date("2026-10-31T12:00:00Z"),
    resultsJson,
  };
}

describe("distDigest", () => {
  test("is closedloop-intel M3's dist_manifest: sha256 over sorted 'path NUL sha NUL' pairs", () => {
    const root = checkout();
    const files = [
      "apps/desktop/dist/main/index.js",
      "apps/desktop/dist/main/index.js.map",
      "apps/desktop/dist/renderer/index.html",
    ];
    const sha = (text: string) =>
      createHash("sha256").update(text).digest("hex");
    const expected = sha(
      files
        .map(
          (name) =>
            `${name}\0${sha(fs.readFileSync(path.join(root, name), "utf8"))}\0`
        )
        .join("")
    );
    assert.deepEqual(distDigest(root), { files: 3, digest: expected });
    write(path.join(root, "apps/desktop/dist/main/index.js"), "changed();\n");
    assert.notEqual(distDigest(root).digest, expected);
  });
});

describe("testOutcomes", () => {
  test("keys every attempt by test id and retry", () => {
    const outcomes = testOutcomes(report());
    assert.equal(outcomes.get("t1-r0")?.status, "failed");
    assert.equal(outcomes.get("t1-r1")?.status, "passed");
    assert.equal(outcomes.get("t1-r1")?.file, "nested/sessions.spec.ts");
    assert.equal(testOutcomes(null).size, 0);
  });
});

describe("reduceLeftovers and indexRecords", () => {
  test("reduces what close left raw, removes raw/, and indexes each record with its attempt's outcome", () => {
    const root = checkout();
    const dir = tempDir();
    write(
      path.join(dir, "raw", SPEC, "t1-r1", "L2", "main", "coverage-1-2-0.json"),
      '{"result":[]}'
    );
    write(path.join(dir, "raw", "_unattributed", "L3", "launch.json"), "{}");
    write(path.join(dir, "tests", SPEC, "t1-r0", "L1.json.gz"), "x");
    assert.deepEqual(reduceLeftovers(dir, root), { reduced: 2, unreduced: [] });
    assert.equal(fs.existsSync(path.join(dir, "raw")), false);
    const records = indexRecords(dir, testOutcomes(report()));
    assert.deepEqual(
      records.map(({ bytes: _bytes, ...rest }) => rest),
      [
        {
          path: "tests/_unattributed/L3.json.gz",
          spec: "_unattributed",
          testId: null,
          retry: null,
          status: "unknown",
        },
        {
          path: `tests/${SPEC}/t1-r0/L1.json.gz`,
          spec: SPEC,
          testId: "t1",
          retry: 0,
          status: "failed",
        },
        {
          path: `tests/${SPEC}/t1-r1/L2.json.gz`,
          spec: SPEC,
          testId: "t1",
          retry: 1,
          status: "passed",
        },
      ]
    );
  });
});

describe("buildManifest", () => {
  test("carries the tested sha, not GITHUB_SHA, and says whether it is the batch target", () => {
    const root = checkout();
    const dir = tempDir();
    const env = {
      BATCH_TARGET_SHA: "1111111111111111111111111111111111111111",
      GITHUB_SHA: "2222222222222222222222222222222222222222",
      GITHUB_RUN_ID: "4242",
      GITHUB_RUN_ATTEMPT: "2",
      GITHUB_EVENT_NAME: "repository_dispatch",
      DESKTOP_E2E_SHARD: "1/2",
      DESKTOP_E2E_WORKERS: "4",
    };
    const manifest = buildManifest(inputs(root, dir, env), NONE_LEFT);
    assert.equal(manifest.format, COVERAGE_MANIFEST_FORMAT);
    assert.equal(manifest.instrument, DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION);
    assert.equal("captureCertification" in manifest, false);
    assert.equal(manifest.sha, env.BATCH_TARGET_SHA);
    assert.equal(manifest.githubSha, env.GITHUB_SHA);
    assert.equal(manifest.shaMatchesBatchTarget, true);
    assert.equal(manifest.runId, "4242");
    assert.equal(manifest.runAttempt, "2");
    assert.equal(manifest.leg, "1/2");
    assert.equal(manifest.dist.archive, DIST_ARCHIVE);
    assert.deepEqual(
      { files: manifest.dist.files, digest: manifest.dist.digest },
      distDigest(root)
    );
    assert.match(manifest.versions.playwright, SEMVER);
    assert.match(manifest.versions.electron, SEMVER);
    assert.equal(manifest.versions.node, process.versions.node);
    const mismatch = buildManifest(
      inputs(root, dir, {
        BATCH_TARGET_SHA: "3333333333333333333333333333333333333333",
      }),
      NONE_LEFT
    );
    assert.equal(mismatch.shaMatchesBatchTarget, false);
    assert.equal(
      buildManifest(inputs(root, dir, {}), NONE_LEFT).shaMatchesBatchTarget,
      null
    );
  });
});

describe("finalizeCoverage", () => {
  test("seals exactly the manifest, the records and the build archive, outside the raw tree", () => {
    const root = checkout();
    const dir = tempDir();
    write(
      path.join(dir, "raw", SPEC, "t1-r1", "L2", "main", "coverage-1-2-0.json"),
      '{"result":[]}'
    );
    const { manifest, sealedDir } = finalizeCoverage(inputs(root, dir, {}));
    dirs.push(sealedDir);
    assert.equal(sealedDir, `${dir}${SEALED_SUFFIX}`);
    assert.deepEqual(
      fs.readdirSync(sealedDir).sort(),
      [DIST_ARCHIVE, MANIFEST_FILE, "tests"].sort()
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(sealedDir, MANIFEST_FILE), "utf8")),
      manifest
    );
    const listed = execFileSync(
      "tar",
      ["-tzf", path.join(sealedDir, DIST_ARCHIVE)],
      { encoding: "utf8" }
    );
    assert.match(listed, PACKED_MAP);
    assert.equal(manifest.leftoversReduced, 1);
    assert.equal(manifest.complete, true);
    assert.deepEqual(
      manifest.incompleteSpecs.map((entry) => entry.spec),
      ["browser-bridge-sidecar.spec.ts"]
    );
    write(
      path.join(dir, "raw", "late", "L9", "main", "coverage-9-9-0.json"),
      "{}"
    );
    assert.equal(fs.existsSync(path.join(sealedDir, "raw")), false);
  });

  test("the build archive holds exactly the build's files and directories, with no AppleDouble member, even for files carrying extended attributes", () => {
    const root = checkout();
    const dist = path.join(root, "apps/desktop/dist");
    const marked = [dist, path.join(dist, "main/index.js.map")].every(
      (target) =>
        spawnSync("xattr", ["-w", "com.closedloop.test", "1", target])
          .status === 0
    );
    const expected = ["apps/desktop/dist"];
    for (const entry of fs.readdirSync(dist, {
      recursive: true,
      withFileTypes: true,
    })) {
      expected.push(
        path.relative(root, path.join(entry.parentPath, entry.name))
      );
    }
    const { sealedDir } = finalizeCoverage(inputs(root, tempDir(), {}));
    dirs.push(sealedDir);
    const members = tarMembers(path.join(sealedDir, DIST_ARCHIVE));
    assert.deepEqual(
      members.filter((m) => path.basename(m).startsWith("._")),
      [],
      `xattrs set: ${marked}`
    );
    assert.deepEqual(members.sort(), expected.sort());
  });

  test("an uninstrumented launch, a setup failure or a failed reduction makes the leg partial, and raw input is never sealed", () => {
    const root = checkout();
    const dir = tempDir();
    write(
      path.join(dir, COVERAGE_INCOMPLETE_DIR, "uninstrumented-1.json"),
      JSON.stringify({
        kind: "uninstrumented",
        testId: "t2",
        retry: 0,
        file: "x.spec.ts",
        reason: "import: boom",
      })
    );
    write(
      path.join(dir, "tests", SPEC, "t3-r0", "L5.json.gz"),
      gzipSync(
        JSON.stringify({
          status: {
            errors: ["setup: app.on is not a function"],
            test: { testId: "t3", retry: 0, file: "y.spec.ts" },
          },
        })
      )
    );
    write(path.join(dir, "raw", SPEC, "t4-r0", "L6", "launch.json"), "{}");
    fs.mkdirSync(path.join(dir, "tests", SPEC, "t4-r0", "L6.json.gz"), {
      recursive: true,
    });
    fs.mkdirSync(
      path.join(dir, "tests", SPEC, "t4-r0", "L6.late-1.json.gz.tmp"),
      { recursive: true }
    );
    const { manifest, sealedDir } = finalizeCoverage(inputs(root, dir, {}));
    dirs.push(sealedDir);
    assert.equal(manifest.complete, false);
    assert.deepEqual(manifest.uninstrumented, [
      { testId: "t2", retry: 0, spec: "x.spec.ts", reason: "import: boom" },
      {
        testId: "t3",
        retry: 0,
        spec: "y.spec.ts",
        reason: "setup: app.on is not a function",
      },
    ]);
    assert.equal(manifest.unreduced.length, 1);
    assert.equal(manifest.unreduced[0]?.testId, "t4");
    assert.equal(fs.existsSync(path.join(dir, "raw")), false);
    assert.equal(fs.existsSync(path.join(sealedDir, "raw")), false);
    assert.equal(
      fs.existsSync(path.join(sealedDir, COVERAGE_INCOMPLETE_DIR)),
      false
    );
  });
});

function runFinalizeCommand(env: Record<string, string>): {
  status: number | null;
  stdout: string;
} {
  const [bin, ...args] = FINALIZE_COMMAND.split(" ");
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

function gitCheckout(): string {
  const root = checkout();
  const git = (...args: string[]) =>
    execFileSync("git", ["-C", root, ...args], { stdio: "pipe" });
  git("init", "-q");
  git(
    "-c",
    "user.email=t@example.test",
    "-c",
    "user.name=t",
    "commit",
    "-q",
    "--allow-empty",
    "-m",
    "fixture"
  );
  return root;
}

describe("the workflow command", () => {
  test("seals the artifact and writes sealed_dir and complete=true", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    const root = gitCheckout();
    const dir = tempDir();
    write(
      path.join(dir, "raw", SPEC, "t1-r0", "L1", "main", "coverage-1-2-0.json"),
      '{"result":[]}'
    );
    const output = path.join(tempDir(), "github-output");
    fs.writeFileSync(output, "");
    const result = runFinalizeCommand({
      DESKTOP_E2E_COVERAGE_DIR: dir,
      DESKTOP_E2E_COVERAGE_CHECKOUT_ROOT: root,
      GITHUB_OUTPUT: output,
    });
    dirs.push(`${dir}${SEALED_SUFFIX}`);
    assert.equal(result.status, 0, result.stdout);
    assert.equal(
      fs.readFileSync(output, "utf8"),
      `sealed_dir=${dir}${SEALED_SUFFIX}\ncomplete=true\n`
    );
    assert.deepEqual(
      fs.readdirSync(`${dir}${SEALED_SUFFIX}`).sort(),
      [DIST_ARCHIVE, MANIFEST_FILE, "tests"].sort()
    );
    assert.match(result.stdout, FINALIZE_SUMMARY);
  });

  test("an uninstrumented launch writes complete=false", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    const root = gitCheckout();
    const dir = tempDir();
    write(
      path.join(dir, COVERAGE_INCOMPLETE_DIR, "uninstrumented-1.json"),
      JSON.stringify({ reason: "import: boom" })
    );
    const output = path.join(tempDir(), "github-output");
    fs.writeFileSync(output, "");
    const result = runFinalizeCommand({
      DESKTOP_E2E_COVERAGE_DIR: dir,
      DESKTOP_E2E_COVERAGE_CHECKOUT_ROOT: root,
      GITHUB_OUTPUT: output,
    });
    dirs.push(`${dir}${SEALED_SUFFIX}`);
    assert.equal(result.status, 0, result.stdout);
    assert.match(fs.readFileSync(output, "utf8"), COMPLETE_FALSE);
  });

  test("an unset coverage directory exits non-zero", {
    timeout: CLI_TIMEOUT_MS,
  }, () => {
    assert.notEqual(runFinalizeCommand({}).status, 0);
  });
});
