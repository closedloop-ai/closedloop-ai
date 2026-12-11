import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  type CoverageGap,
  setupFailures,
  uninstrumentedLaunches,
} from "./desktop-e2e-coverage-gaps";
import { keepUnreducedLaunch } from "./desktop-e2e-coverage-keep-raw";
import {
  CHECKOUT_ROOT,
  COVERAGE_INCOMPLETE_SPECS,
  DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
  RAW_DIR,
  reduceLaunchInto,
  TESTS_DIR,
} from "./desktop-e2e-coverage-reduce";

export const COVERAGE_MANIFEST_FORMAT = "sa-e2e-cov-1";
export const DIST_ARCHIVE = "dist-maps.tar.gz";
export const MANIFEST_FILE = "manifest.json";
export const SEALED_SUFFIX = "-sealed";
const DESKTOP_DIST = "apps/desktop/dist";
const RESULTS_JSON = "apps/desktop/playwright-report-e2e/results.json";
const RECORD_SUFFIX = ".json.gz";
const GROUP_KEY = /^(.*)-r(\d+)$/;

export type DistDigest = { files: number; digest: string };

export type TestOutcome = { file: string; title: string; status: string };

export type TestRecordEntry = {
  path: string;
  spec: string;
  testId: string | null;
  retry: number | null;
  status: string;
  bytes: number;
};

export type CoverageManifest = {
  format: typeof COVERAGE_MANIFEST_FORMAT;
  instrument: string;
  sha: string;
  batchTargetSha: string | null;
  githubSha: string | null;
  shaMatchesBatchTarget: boolean | null;
  runId: string | null;
  runAttempt: string | null;
  event: string | null;
  leg: string | null;
  workers: string | null;
  checkoutRoot: string;
  dist: DistDigest & { archive: string };
  versions: { playwright: string; electron: string; node: string };
  records: TestRecordEntry[];
  leftoversReduced: number;
  complete: boolean;
  uninstrumented: CoverageGap[];
  unreduced: CoverageGap[];
  incompleteSpecs: readonly { spec: string; reason: string }[];
  createdAt: string;
};

export type LeftoverReduction = { reduced: number; unreduced: CoverageGap[] };

function sha256File(file: string): string {
  return createHash("sha256").update(fs.readFileSync(file)).digest("hex");
}

export function walkFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(full);
      } else if (entry.isFile()) {
        out.push(full);
      }
    }
  };
  visit(root);
  return out;
}

export function posixRelative(from: string, to: string): string {
  return path.relative(from, to).split(path.sep).join("/");
}

export function distDigest(checkoutRoot: string): DistDigest {
  const files = walkFiles(path.join(checkoutRoot, DESKTOP_DIST))
    .map(
      (file) => [posixRelative(checkoutRoot, file), sha256File(file)] as const
    )
    .sort(([a], [b]) => (a < b ? -1 : Number(a > b)));
  const digest = createHash("sha256")
    .update(files.map(([name, hash]) => `${name}\0${hash}\0`).join(""))
    .digest("hex");
  return { files: files.length, digest };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function arrayOf(value: unknown, key: string): unknown[] {
  if (!isRecord(value)) {
    return [];
  }
  const field = value[key];
  return Array.isArray(field) ? field : [];
}

function specOutcomes(spec: unknown, out: Map<string, TestOutcome>): void {
  if (!(isRecord(spec) && typeof spec.id === "string")) {
    return;
  }
  const file = typeof spec.file === "string" ? spec.file : "";
  const title = typeof spec.title === "string" ? spec.title : "";
  for (const entry of arrayOf(spec, "tests")) {
    for (const result of arrayOf(entry, "results")) {
      if (
        isRecord(result) &&
        typeof result.retry === "number" &&
        typeof result.status === "string"
      ) {
        out.set(`${spec.id}-r${result.retry}`, {
          file,
          title,
          status: result.status,
        });
      }
    }
  }
}

export function testOutcomes(report: unknown): Map<string, TestOutcome> {
  const out = new Map<string, TestOutcome>();
  const pending = [...arrayOf(report, "suites")];
  for (let suite = pending.pop(); suite !== undefined; suite = pending.pop()) {
    for (const spec of arrayOf(suite, "specs")) {
      specOutcomes(spec, out);
    }
    pending.push(...arrayOf(suite, "suites"));
  }
  return out;
}

export function reduceLeftovers(
  coverageDir: string,
  checkoutRoot: string
): LeftoverReduction {
  const rawRoot = path.join(coverageDir, RAW_DIR);
  const launchDirs = new Set<string>();
  for (const file of walkFiles(rawRoot)) {
    const relative = posixRelative(rawRoot, file).split("/");
    const marker = relative.findIndex(
      (part, index) =>
        (part === "main" || part === "renderer" || part === "launch.json") &&
        index > 0
    );
    if (marker > 0) {
      launchDirs.add(path.join(rawRoot, ...relative.slice(0, marker)));
    }
  }
  let reduced = 0;
  const unreduced: CoverageGap[] = [];
  for (const launchDir of [...launchDirs].sort()) {
    const group = path.relative(rawRoot, path.dirname(launchDir));
    try {
      reduceLaunchInto(
        launchDir,
        path.join(coverageDir, TESTS_DIR, group),
        checkoutRoot
      );
      reduced += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const key = GROUP_KEY.exec(path.basename(group));
      unreduced.push({
        testId: key?.[1] ?? null,
        retry: key ? Number(key[2]) : null,
        spec: path.dirname(group) === "." ? null : path.dirname(group),
        reason: `reduce ${path.basename(launchDir)}: ${message}`,
      });
      console.log(
        `desktop e2e coverage: ${launchDir} not reduced (${message})`
      );
      keepUnreducedLaunch(launchDir, rawRoot);
    }
  }
  fs.rmSync(rawRoot, { recursive: true, force: true });
  return { reduced, unreduced };
}

export function indexRecords(
  coverageDir: string,
  outcomes: ReadonlyMap<string, TestOutcome>
): TestRecordEntry[] {
  const testsRoot = path.join(coverageDir, TESTS_DIR);
  return walkFiles(testsRoot)
    .filter((file) => file.endsWith(RECORD_SUFFIX))
    .map((file) => {
      const relative = posixRelative(testsRoot, file);
      const parts = relative.split("/");
      const key = parts.length >= 3 ? (parts.at(-2) ?? "") : "";
      const match = GROUP_KEY.exec(key);
      return {
        path: `${TESTS_DIR}/${relative}`,
        spec: parts[0] ?? "",
        testId: match?.[1] ?? null,
        retry: match ? Number(match[2]) : null,
        status: outcomes.get(key)?.status ?? "unknown",
        bytes: fs.statSync(file).size,
      };
    })
    .sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
}

function packageVersion(name: string): string {
  try {
    const require = createRequire(
      pathToFileURL(path.join(CHECKOUT_ROOT, "apps/desktop/package.json"))
    );
    const manifest: unknown = require(`${name}/package.json`);
    return isRecord(manifest) && typeof manifest.version === "string"
      ? manifest.version
      : "unknown";
  } catch {
    return "unknown";
  }
}

function headSha(checkoutRoot: string): string {
  return execFileSync("git", ["-C", checkoutRoot, "rev-parse", "HEAD"], {
    encoding: "utf8",
    maxBuffer: 1024,
  }).trim();
}

function readReport(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

export type FinalizeInputs = {
  coverageDir: string;
  checkoutRoot: string;
  env: NodeJS.ProcessEnv;
  sha: string;
  now: Date;
  resultsJson: string;
};

export function buildManifest(
  inputs: FinalizeInputs,
  leftovers: LeftoverReduction
): CoverageManifest {
  const env = inputs.env;
  const outcomes = testOutcomes(readReport(inputs.resultsJson));
  const records = indexRecords(inputs.coverageDir, outcomes);
  const uninstrumented = [
    ...uninstrumentedLaunches(inputs.coverageDir),
    ...setupFailures(
      records.map((entry) => path.join(inputs.coverageDir, entry.path))
    ),
  ];
  const batchTargetSha = env.BATCH_TARGET_SHA?.trim() || null;
  return {
    format: COVERAGE_MANIFEST_FORMAT,
    instrument: DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
    sha: inputs.sha,
    batchTargetSha,
    githubSha: env.GITHUB_SHA?.trim() || null,
    shaMatchesBatchTarget:
      batchTargetSha === null ? null : batchTargetSha === inputs.sha,
    runId: env.GITHUB_RUN_ID?.trim() || null,
    runAttempt: env.GITHUB_RUN_ATTEMPT?.trim() || null,
    event: env.GITHUB_EVENT_NAME?.trim() || null,
    leg: env.DESKTOP_E2E_SHARD?.trim() || null,
    workers: env.DESKTOP_E2E_WORKERS?.trim() || null,
    checkoutRoot: inputs.checkoutRoot,
    dist: { ...distDigest(inputs.checkoutRoot), archive: DIST_ARCHIVE },
    versions: {
      playwright: packageVersion("@playwright/test"),
      electron: packageVersion("electron"),
      node: process.versions.node,
    },
    records,
    leftoversReduced: leftovers.reduced,
    complete: uninstrumented.length === 0 && leftovers.unreduced.length === 0,
    uninstrumented,
    unreduced: leftovers.unreduced,
    incompleteSpecs: COVERAGE_INCOMPLETE_SPECS,
    createdAt: inputs.now.toISOString(),
  };
}

export type FinalizeResult = { manifest: CoverageManifest; sealedDir: string };

export function finalizeCoverage(inputs: FinalizeInputs): FinalizeResult {
  const leftovers = reduceLeftovers(inputs.coverageDir, inputs.checkoutRoot);
  const sealedDir = `${inputs.coverageDir}${SEALED_SUFFIX}`;
  fs.rmSync(sealedDir, { recursive: true, force: true });
  fs.mkdirSync(sealedDir, { recursive: true });
  execFileSync(
    "tar",
    [
      "-czf",
      path.join(sealedDir, DIST_ARCHIVE),
      "-C",
      inputs.checkoutRoot,
      DESKTOP_DIST,
    ],
    { stdio: "inherit", env: { ...process.env, COPYFILE_DISABLE: "1" } }
  );
  const manifest = buildManifest(inputs, leftovers);
  fs.mkdirSync(path.join(inputs.coverageDir, TESTS_DIR), { recursive: true });
  fs.renameSync(
    path.join(inputs.coverageDir, TESTS_DIR),
    path.join(sealedDir, TESTS_DIR)
  );
  fs.writeFileSync(
    path.join(sealedDir, MANIFEST_FILE),
    `${JSON.stringify(manifest, null, 2)}\n`
  );
  return { manifest, sealedDir };
}

function main(): void {
  const coverageDir = process.env.DESKTOP_E2E_COVERAGE_DIR;
  if (!coverageDir) {
    throw new Error("DESKTOP_E2E_COVERAGE_DIR is not set");
  }
  const checkoutRoot =
    process.env.DESKTOP_E2E_COVERAGE_CHECKOUT_ROOT?.trim() || CHECKOUT_ROOT;
  const { manifest, sealedDir } = finalizeCoverage({
    coverageDir,
    checkoutRoot,
    env: process.env,
    sha: headSha(checkoutRoot),
    now: new Date(),
    resultsJson: path.join(checkoutRoot, RESULTS_JSON),
  });
  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    fs.appendFileSync(
      output,
      `sealed_dir=${sealedDir}\ncomplete=${manifest.complete}\n`
    );
  }
  const bytes = manifest.records.reduce((sum, entry) => sum + entry.bytes, 0);
  console.log(
    `desktop e2e coverage: ${manifest.records.length} records (${bytes} bytes), ${manifest.leftoversReduced} reduced at finalize, complete ${manifest.complete} (${manifest.uninstrumented.length} uninstrumented, ${manifest.unreduced.length} unreduced), dist ${manifest.dist.files} files ${manifest.dist.digest}, sha ${manifest.sha}`
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
