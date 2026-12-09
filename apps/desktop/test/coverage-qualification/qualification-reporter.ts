import { execFileSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from "@playwright/test/reporter";
import {
  instrumentHelperFiles,
  QUALIFICATION_CONFIG_FILE,
  QUALIFICATION_SUITE_DIR,
  qualificationDirs,
  RECEIPT_FILE,
} from "./qualification-env";
import {
  buildReceipt,
  cliFilters,
  configFilters,
  hashFiles,
  type TestOutcome,
} from "./receipt";
import {
  MINIMUM_RUNS_ANNOTATION,
  RACE_ANNOTATION,
  ROW_ANNOTATION,
  VARIANT_ANNOTATION,
} from "./rows";

const require = createRequire(import.meta.url);

function version(pkg: string): string {
  return (require(`${pkg}/package.json`) as { version: string }).version;
}

export type GitRunner = (args: string[]) => string;

const runGit: GitRunner = (args) =>
  execFileSync("git", args, {
    cwd: QUALIFICATION_SUITE_DIR,
    encoding: "utf8",
  });

function checkoutSha(git: GitRunner): string | null {
  try {
    return git(["rev-parse", "HEAD"]).trim();
  } catch {
    return null;
  }
}

function checkoutStatus(git: GitRunner): string[] | null {
  try {
    return git(["status", "--porcelain"])
      .split("\n")
      .filter((line) => line.trim() !== "");
  } catch {
    return null;
  }
}

export function receiptFiles(): Record<string, string> {
  return hashFiles(
    QUALIFICATION_SUITE_DIR,
    "apps/desktop/test/coverage-qualification",
    {
      "apps/desktop/playwright.coverage-qualification.config.ts":
        QUALIFICATION_CONFIG_FILE,
      ...instrumentHelperFiles(),
    }
  );
}

export function qualificationReceipt(
  tests: TestOutcome[],
  run: { status: string; filters: string[] },
  git: GitRunner = runGit
) {
  return buildReceipt({
    tests,
    run,
    versions: {
      electron: version("electron"),
      playwright: version("@playwright/test"),
      node: process.version,
    },
    runner: process.env.RUNNER_NAME ?? null,
    checkoutSha: checkoutSha(git),
    checkoutStatus: checkoutStatus(git),
    files: receiptFiles(),
    createdAt: new Date().toISOString(),
  });
}

export default class QualificationReporter implements Reporter {
  private readonly tests: TestOutcome[] = [];
  private filters: string[] = [];

  onBegin(config: FullConfig, _suite: Suite): void {
    this.filters = [...configFilters(config), ...cliFilters(process.argv)];
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const row = test.annotations.find(
      (a) => a.type === ROW_ANNOTATION
    )?.description;
    if (row === undefined) {
      return;
    }
    const annotation = (type: string) =>
      test.annotations.find((a) => a.type === type)?.description;
    const rate = annotation(RACE_ANNOTATION);
    const minimumRuns = annotation(MINIMUM_RUNS_ANNOTATION);
    let outcome: TestOutcome["outcome"] = "failed";
    if (result.status === "skipped") {
      outcome = "skipped";
    } else if (result.status === "passed") {
      outcome = "passed";
    }
    this.tests.push({
      row,
      variant: annotation(VARIANT_ANNOTATION) ?? null,
      title: test.titlePath().slice(1).join(" > "),
      outcome,
      registeredPassRate: rate === undefined ? null : Number(rate),
      minimumRuns: minimumRuns === undefined ? null : Number(minimumRuns),
    });
  }

  onEnd(result: FullResult): void {
    const { dir } = qualificationDirs();
    const receipt = qualificationReceipt(this.tests, {
      status: result.status,
      filters: this.filters,
    });
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, RECEIPT_FILE),
      `${JSON.stringify(receipt, null, 2)}\n`
    );
  }
}
