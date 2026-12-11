#!/usr/bin/env node
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const REPORT_PATH = process.argv[2]
  ? path.resolve(process.argv[2])
  : path.join(
      import.meta.dirname,
      "..",
      "playwright-report-e2e",
      "results.json"
    );

function fail(message) {
  process.stderr.write(`e2e result assertion FAILED: ${message}\n`);
  process.exit(1);
}

function readReport() {
  let raw;
  try {
    raw = readFileSync(REPORT_PATH, "utf8");
  } catch (error) {
    fail(
      `could not read the Playwright JSON report at ${REPORT_PATH} (${error instanceof Error ? error.message : String(error)}). The suite may have died before writing it — treating an absent report as a pass is exactly the failure mode ISS-5111 closes.`
    );
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    fail(
      `the Playwright JSON report at ${REPORT_PATH} is not valid JSON (${error instanceof Error ? error.message : String(error)}); a truncated report means the run did not finish cleanly.`
    );
    return null;
  }
}

function failingTitles(report) {
  const titles = [];
  const visitSuite = (suite) => {
    for (const spec of suite.specs ?? []) {
      if (spec.ok !== true) {
        titles.push(specKey(spec));
      }
    }
    for (const child of suite.suites ?? []) {
      visitSuite(child);
    }
  };
  for (const suite of report.suites ?? []) {
    visitSuite(suite);
  }
  return titles;
}

function statCount(stats, key) {
  return typeof stats[key] === "number" ? stats[key] : 0;
}

const WORKER_TEARDOWN_TIMEOUT_HEADER =
  /^Worker teardown timeout of .*exceeded\.$/;

const TEARDOWN_TOLERATED_EXIT = 78;

const ANSI_SGR_PATTERN = new RegExp(
  `${String.fromCharCode(27)}\\[[0-9;]*m`,
  "g"
);

function normalizedFirstLine(message) {
  const [firstLine] = message.split("\n");
  return firstLine.replace(ANSI_SGR_PATTERN, "").trim();
}

function isToleratedRunnerError(message) {
  return WORKER_TEARDOWN_TIMEOUT_HEADER.test(normalizedFirstLine(message));
}

function runnerErrorMessages(report) {
  const errors = Array.isArray(report.errors) ? report.errors : [];
  return errors.map((error) => {
    if (typeof error?.message === "string") {
      return error.message;
    }
    if (typeof error?.stack === "string") {
      return error.stack;
    }
    return JSON.stringify(error);
  });
}

const QUARANTINE_REPORT = "dd-quarantine.json";

function specKey(spec) {
  return `${spec.file ?? "?"}:${spec.line ?? "?"} › ${spec.title}`;
}

function readQuarantinedKeys() {
  const keys = new Set();
  let parsed;
  try {
    parsed = JSON.parse(
      readFileSync(
        path.join(path.dirname(REPORT_PATH), QUARANTINE_REPORT),
        "utf8"
      )
    );
  } catch {
    return keys;
  }
  for (const spec of Array.isArray(parsed?.quarantinedSpecs)
    ? parsed.quarantinedSpecs
    : []) {
    if (isNamedSpec(spec)) {
      keys.add(specKey(spec));
    }
  }
  return keys;
}

function isNamedSpec(spec) {
  return (
    typeof spec?.file === "string" &&
    spec.file.length > 0 &&
    Number.isInteger(spec?.line) &&
    spec.line > 0 &&
    typeof spec?.title === "string" &&
    spec.title.length > 0
  );
}

const report = readReport();
const stats = report?.stats;
if (!stats || typeof stats.unexpected !== "number") {
  fail(
    "the Playwright JSON report has no numeric `stats.unexpected`; the reporter contract changed or the run did not complete."
  );
}

const runnerErrors = runnerErrorMessages(report);
const fatalRunnerErrors = runnerErrors.filter(
  (message) => !isToleratedRunnerError(message)
);
if (fatalRunnerErrors.length > 0) {
  fail(
    `RUNNER-LEVEL FAILURE: the Playwright JSON report carries ${fatalRunnerErrors.length} top-level error(s), which means the run itself failed (for example a spec that aborted the suite at load time) rather than an individual spec failing. \`stats.unexpected\` is ${stats.unexpected} and does NOT reflect these:\n${fatalRunnerErrors.map((message) => `  - ${message}`).join("\n")}`
  );
}

const toleratedRunnerErrors = runnerErrors.filter(isToleratedRunnerError);
if (toleratedRunnerErrors.length > 0) {
  process.stderr.write(
    `::warning::e2e runner reported ${toleratedRunnerErrors.length} teardown-class error(s) after the suite had already produced its verdict; not treated as a suite failure (ISS-5804).\n${toleratedRunnerErrors.map((message) => `  - ${message}`).join("\n")}\n`
  );
}

const unexpected = stats.unexpected;
const flaky = statCount(stats, "flaky");
const expected = statCount(stats, "expected");
const skipped = statCount(stats, "skipped");
const outcomes = expected + skipped + unexpected + flaky;

if (outcomes === 0) {
  fail(
    "NOTHING RAN: the Playwright JSON report records zero outcomes (expected + skipped + unexpected + flaky all 0). An empty run cannot prove the suite passed, and treating it as a pass is the failure mode ISS-5111 closes."
  );
}

const quarantinedKeys = readQuarantinedKeys();
let absorbedTitles = [];
if (unexpected > 0) {
  const titles = failingTitles(report);
  const unabsorbed =
    titles.length === unexpected
      ? titles.filter((title) => !quarantinedKeys.has(title))
      : titles;
  absorbedTitles = titles.filter((title) => quarantinedKeys.has(title));

  if (unabsorbed.length > 0 || titles.length !== unexpected) {
    fail(
      `SPEC FAILURES: ${unexpected} spec(s) failed every attempt, ${unabsorbed.length} of them NOT quarantined in Datadog:\n${unabsorbed.map((title) => `  - ${title}`).join("\n")}`
    );
  }

  process.stderr.write(
    `::warning::e2e suite had ${unexpected} failing spec(s), ALL of them quarantined in Datadog Test Management; not treated as a suite failure (ISS-10132). Quarantine is not coverage — each of these is ungated until its tag comes off:\n${absorbedTitles.map((title) => `  - ${title}`).join("\n")}\n`
  );
}

process.stdout.write(
  `e2e result assertion passed: ${unexpected} unexpected (${absorbedTitles.length} Datadog-quarantined), 0 fatal runner errors (${toleratedRunnerErrors.length} tolerated), ${expected} passed, ${skipped} skipped, ${flaky} flaky.\n`
);

if (toleratedRunnerErrors.length > 0) {
  process.exit(TEARDOWN_TOLERATED_EXIT);
}
