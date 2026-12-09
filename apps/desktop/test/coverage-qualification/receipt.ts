import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { listFiles } from "./qualification-env";
import { EVIDENCE_ELSEWHERE, REQUIRED_ROWS } from "./required-rows";
import { REQUIRED_VARIANTS } from "./required-variants";

export const QUALIFICATION_RECEIPT_FORMAT =
  "sa-e2e-cov-qualification-receipt-3";

export type TestOutcome = {
  row: string;
  variant: string | null;
  title: string;
  outcome: "passed" | "failed" | "skipped";
  registeredPassRate: number | null;
  minimumRuns: number | null;
};

export type VariantReceipt = {
  result: "pass" | "fail" | "not_run" | "missing" | "unregistered";
  passed: number;
  failed: number;
  skipped: number;
  race: {
    registeredPassRate: number;
    minimumRuns: number;
    measuredPassRate: number | null;
    runs: number;
  } | null;
};

export type RowReceipt = {
  result: "pass" | "fail" | "missing";
  tests: number;
  passed: number;
  failed: number;
  skipped: number;
  failedTests: string[];
  variants: Record<string, VariantReceipt>;
};

export type ReceiptInput = {
  tests: TestOutcome[];
  run: { status: string; filters: string[] };
  versions: { electron: string; playwright: string; node: string };
  runner: string | null;
  checkoutSha: string | null;
  checkoutStatus: string[] | null;
  files: Record<string, string>;
  createdAt: string;
};

function variantReceipt(
  tests: readonly TestOutcome[],
  registered: boolean
): VariantReceipt {
  const passed = tests.filter((t) => t.outcome === "passed").length;
  const failed = tests.filter((t) => t.outcome === "failed").length;
  const skipped = tests.filter((t) => t.outcome === "skipped").length;
  const runs = passed + failed;
  const counts = { passed, failed, skipped };
  if (!registered) {
    return { result: "unregistered", ...counts, race: null };
  }
  if (tests.length === 0) {
    return { result: "missing", ...counts, race: null };
  }
  if (runs === 0) {
    return { result: "not_run", ...counts, race: null };
  }
  if (!tests.some((t) => t.registeredPassRate !== null)) {
    return { result: failed === 0 ? "pass" : "fail", ...counts, race: null };
  }
  const registeredPassRate = Math.max(
    ...tests.map((t) => t.registeredPassRate ?? 1)
  );
  const minimumRuns = Math.max(...tests.map((t) => t.minimumRuns ?? 1), 1);
  const measuredPassRate = passed / runs;
  const pass = runs >= minimumRuns && measuredPassRate >= registeredPassRate;
  return {
    result: pass ? "pass" : "fail",
    ...counts,
    race: { registeredPassRate, minimumRuns, measuredPassRate, runs },
  };
}

function rowReceipt(id: string, tests: readonly TestOutcome[]): RowReceipt {
  const registered = (REQUIRED_VARIANTS[id] ?? []).map((v) => `${id}:${v}`);
  const named = [...new Set(tests.map((t) => t.variant ?? `${id}:(none)`))];
  const variants: Record<string, VariantReceipt> = {};
  for (const variant of [...new Set([...registered, ...named])].sort()) {
    const own = tests.filter((t) => (t.variant ?? `${id}:(none)`) === variant);
    variants[variant] = variantReceipt(own, registered.includes(variant));
  }
  let result: RowReceipt["result"] = "fail";
  if (tests.length === 0) {
    result = "missing";
  } else if (
    registered.length > 0 &&
    Object.values(variants).every((v) => v.result === "pass")
  ) {
    result = "pass";
  }
  return {
    result,
    tests: tests.length,
    passed: tests.filter((t) => t.outcome === "passed").length,
    failed: tests.filter((t) => t.outcome === "failed").length,
    skipped: tests.filter((t) => t.outcome === "skipped").length,
    failedTests: tests
      .filter((t) => t.outcome === "failed")
      .map((t) => t.title),
    variants,
  };
}

function variantFailure(variant: string, receipt: VariantReceipt): string {
  const race = receipt.race;
  const detail =
    race === null
      ? ""
      : ` (${race.runs} runs against a minimum of ${race.minimumRuns}, pass rate ${race.measuredPassRate} against ${race.registeredPassRate})`;
  return `variant ${variant} is ${receipt.result}${detail}`;
}

export function buildReceipt(input: ReceiptInput) {
  const byRow = new Map<string, TestOutcome[]>(
    REQUIRED_ROWS.map((id) => [id, []])
  );
  for (const test of input.tests) {
    byRow.set(test.row, [...(byRow.get(test.row) ?? []), test]);
  }
  const rows: Record<string, RowReceipt> = {};
  for (const id of [...byRow.keys()].sort(compareRows)) {
    rows[id] = rowReceipt(id, byRow.get(id) ?? []);
  }
  const failures: string[] = [];
  if (input.run.status !== "passed") {
    failures.push(`the Playwright run's status is ${input.run.status}`);
  }
  for (const filter of input.run.filters) {
    failures.push(`the run was filtered: ${filter}`);
  }
  if (input.checkoutStatus === null) {
    failures.push("the checkout's git status could not be read");
  } else if (input.checkoutStatus.length > 0) {
    failures.push(
      `the checkout has ${input.checkoutStatus.length} uncommitted change(s): ${input.checkoutStatus.slice(0, 5).join(", ")}`
    );
  }
  for (const [id, receipt] of Object.entries(rows)) {
    if (receipt.result === "missing") {
      failures.push(`row ${id} is missing`);
    }
    for (const [variant, v] of Object.entries(receipt.variants)) {
      if (v.result !== "pass") {
        failures.push(variantFailure(variant, v));
      }
    }
  }
  return {
    format: QUALIFICATION_RECEIPT_FORMAT,
    createdAt: input.createdAt,
    passed: failures.length === 0,
    failures,
    run: input.run,
    checkoutSha: input.checkoutSha,
    checkoutStatus: input.checkoutStatus,
    runner: input.runner,
    versions: input.versions,
    rows,
    elsewhere: { ...EVIDENCE_ELSEWHERE },
    files: input.files,
  };
}

const VALUE_OPTIONS = new Set([
  "-c",
  "--config",
  "-j",
  "--workers",
  "--reporter",
  "--timeout",
  "--retries",
  "--repeat-each",
  "--output",
  "--max-failures",
  "--global-timeout",
  "--trace",
  "--tsconfig",
  "--update-snapshots",
  "-u",
]);
const FILTER_VALUE_OPTIONS = new Set([
  "-g",
  "--grep",
  "--grep-invert",
  "--project",
  "--shard",
  "--test-list",
  "--test-list-invert",
]);
const FILTER_FLAGS = new Set(["--last-failed", "--only-changed"]);

function classifyArg(
  arg: string,
  next: string | undefined
): { filter: string | null; skip: number } {
  const inline = arg.includes("=");
  const name = inline ? (arg.split("=", 1)[0] ?? arg) : arg;
  const skip = inline ? 0 : 1;
  if (FILTER_FLAGS.has(name)) {
    return { filter: `option ${arg}`, skip: 0 };
  }
  if (FILTER_VALUE_OPTIONS.has(name)) {
    return {
      filter: inline ? `option ${arg}` : `option ${arg} ${next ?? ""}`.trim(),
      skip,
    };
  }
  if (VALUE_OPTIONS.has(name)) {
    return { filter: null, skip };
  }
  return {
    filter: arg.startsWith("-") ? null : `file argument ${arg}`,
    skip: 0,
  };
}

export function cliFilters(argv: readonly string[]): string[] {
  const start = argv.indexOf("test");
  if (start === -1) {
    return [];
  }
  const out: string[] = [];
  const args = argv.slice(start + 1);
  for (let i = 0; i < args.length; i += 1) {
    const { filter, skip } = classifyArg(args[i] ?? "", args[i + 1]);
    if (filter !== null) {
      out.push(filter);
    }
    i += skip;
  }
  return out;
}

export function configFilters(config: {
  grep: RegExp | RegExp[];
  grepInvert: RegExp | RegExp[] | null;
  shard: { current: number; total: number } | null;
}): string[] {
  const out: string[] = [];
  const greps = Array.isArray(config.grep) ? config.grep : [config.grep];
  if (greps.some((g) => g.source !== ".*")) {
    out.push(`grep ${greps.map(String).join(", ")}`);
  }
  const inverts = config.grepInvert === null ? [] : [config.grepInvert].flat();
  if (inverts.length > 0) {
    out.push(`grepInvert ${inverts.map(String).join(", ")}`);
  }
  if (config.shard !== null) {
    out.push(`shard ${config.shard.current}/${config.shard.total}`);
  }
  return out;
}

export function compareRows(a: string, b: string): number {
  const parse = (id: string) =>
    [
      id.charAt(0) === "W" ? 0 : 1,
      Number.parseInt(id.slice(1), 10) || 0,
    ] as const;
  const [ka, na] = parse(a);
  const [kb, nb] = parse(b);
  return ka - kb || na - nb || a.localeCompare(b);
}

export function hashFiles(
  dir: string,
  prefix: string,
  extra: Record<string, string> = {}
): Record<string, string> {
  const out: Record<string, string> = {};
  const hash = (file: string) =>
    createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  for (const rel of listFiles(dir)) {
    out[`${prefix}/${rel}`] = hash(path.join(dir, rel));
  }
  for (const [key, file] of Object.entries(extra)) {
    out[key] = hash(file);
  }
  return out;
}
