import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, test } from "vitest";
import { TYPECHECK_PROJECTS } from "../scripts/typecheck-projects.mjs";

const desktopDir = path.dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const DEFERRED_SUITE_BASELINE: readonly string[] = [
  "test/app-menu.test.ts",
  "test/artifact-ref-extractor.test.ts",
  "test/attribution-importer.test.ts",
  "test/batch-event-inserts.test.ts",
  "test/billing-mode-read-path-parity.test.ts",
  "test/bootstrap-crash-handlers.test.ts",
  "test/branch-cost-evidence.test.ts",
  "test/branch-reads-contract.test.ts",
  "test/claude-subagent-row-dedup.test.ts",
  "test/collection-mode.test.ts",
  "test/component-invocations-command-key-identity.test.ts",
  "test/component-invocations-idempotent-insert.test.ts",
  "test/component-invocations-materialization.test.ts",
  "test/component-invocations-skill-command-shadow.test.ts",
  "test/cost-reconciliation-service.test.ts",
  "test/dashboard-queries-contract.test.ts",
  "test/data-revision-rebuild.test.ts",
  "test/data-revision-targeted-resync.test.ts",
  "test/desktop-analytics-http-lane.test.ts",
  "test/desktop-identity-client.test.ts",
  "test/desktop-telemetry-http-client.test.ts",
  "test/feature-flags-shared-ui.test.ts",
  "test/gateway-recovery.test.ts",
  "test/import-revision-seal-orphan-heal.test.ts",
  "test/ingest-orchestrator.test.ts",
  "test/ipc-sender-gates.test.ts",
  "test/keyboard-activation.test.ts",
  "test/local-session-pull-requests.test.ts",
  "test/local-transcript-path-resolver.test.ts",
  "test/maintenance-write-txs.test.ts",
  "test/model-pricing-sqlite.test.ts",
  "test/owner-facet-session-population.test.ts",
  "test/reconciliation-cause-hint.test.ts",
  "test/session-trace-branch-resolution.test.ts",
  "test/shared-agent-sessions-api.test.ts",
  "test/shared-agent-sessions-sort.test.ts",
  "test/shared-branch-trace.test.ts",
  "test/shared-branches-api.test.ts",
  "test/shared-branches-associated-pr.test.ts",
  "test/shared-trace-comments-store.test.ts",
  "test/sqlite-conversion-golden.test.ts",
  "test/store-integrity-probe.test.ts",
  "test/tool-call-detail-import.test.ts",
  "test/wal-probe-health-monitored.test.ts",
  "test/work-item-occurrences.test.ts",
];

const TESTS_PROJECT_INCLUDE = "test/**/*.ts";
const E2E_PROJECT_INCLUDE = "test/e2e/**/*.ts";
const E2E_EXCLUDE_ENTRY = "test/e2e";

const TESTS_PROJECT_CONFIG = "tsconfig.tests.json";
const E2E_PROJECT_CONFIG = "tsconfig.e2e.json";
const SCRIPTS_PROJECT_CONFIG = "tsconfig.scripts.json";
const SCRIPTS_PROJECT_INCLUDE: readonly string[] = [
  "scripts/**/*.ts",
  "scripts/**/*.mts",
];
const RUNS_PROJECT_RUNNER_RE = /\brun-typecheck-passes\.mjs\b/;

function readJsonc(relativePath: string): Record<string, unknown> {
  const absolutePath = path.join(desktopDir, relativePath);
  const raw = readFileSync(absolutePath, "utf8");
  const parsed = ts.parseConfigFileTextToJson(absolutePath, raw);
  if (parsed.error) {
    throw new Error(`${relativePath} is not parseable as a tsconfig`);
  }
  const config: unknown = parsed.config;
  if (!(config && typeof config === "object")) {
    throw new Error(`${relativePath} did not parse to an object`);
  }
  return config as Record<string, unknown>;
}

function readStringArray(
  config: Record<string, unknown>,
  key: string,
  label: string
): string[] {
  const value = config[key];
  if (!Array.isArray(value)) {
    throw new Error(`${label} has no \`${key}\` array`);
  }
  if (value.some((entry) => typeof entry !== "string")) {
    throw new Error(`${label} \`${key}\` holds a non-string entry`);
  }
  return value as string[];
}

function nonBaselineDeferrals(deferred: readonly string[]): string[] {
  const baseline = new Set(DEFERRED_SUITE_BASELINE);
  return deferred.filter((entry) => !baseline.has(entry));
}

describe("ISS-5142 desktop typecheck coverage", () => {
  test("the gate's project inventory still covers the tests, e2e and scripts projects", () => {
    const projects = new Map(
      TYPECHECK_PROJECTS.map((entry) => [entry.project, entry])
    );

    assert.ok(
      projects.has(TESTS_PROJECT_CONFIG),
      `the typecheck runner must cover ${TESTS_PROJECT_CONFIG} or apps/desktop/test/** goes unchecked again`
    );
    assert.ok(
      projects.has(E2E_PROJECT_CONFIG),
      `the typecheck runner must cover ${E2E_PROJECT_CONFIG} or apps/desktop/test/e2e/** goes unchecked again`
    );
    assert.ok(
      projects.has(SCRIPTS_PROJECT_CONFIG),
      `the typecheck runner must cover ${SCRIPTS_PROJECT_CONFIG} or apps/desktop/scripts/** goes unchecked again (ISS-12115)`
    );

    const buildInfoFiles = TYPECHECK_PROJECTS.map(
      (entry) => entry.tsBuildInfoFile
    );
    assert.equal(
      new Set(buildInfoFiles).size,
      buildInfoFiles.length,
      "each typecheck project needs its own tsBuildInfoFile"
    );

    for (const entry of TYPECHECK_PROJECTS) {
      assert.ok(
        existsSync(path.join(desktopDir, entry.project)),
        `${entry.project} is listed in TYPECHECK_PROJECTS but does not exist`
      );
    }
  });

  test("the typecheck script runs the project runner", () => {
    const manifest = JSON.parse(
      readFileSync(path.join(desktopDir, "package.json"), "utf8")
    ) as { scripts?: Record<string, string> };
    const scripts = manifest.scripts;
    assert.ok(scripts, "apps/desktop/package.json has no scripts block");

    const typecheck = scripts.typecheck;
    assert.ok(typecheck, "apps/desktop has no `typecheck` script");
    assert.match(
      typecheck,
      RUNS_PROJECT_RUNNER_RE,
      "`typecheck` must run scripts/run-typecheck-passes.mjs or no tsc project is checked at all"
    );
    assert.ok(
      existsSync(path.join(desktopDir, "scripts/run-typecheck-passes.mjs")),
      "the typecheck runner script is missing"
    );
  });

  test("the tests project still covers the whole test tree by default", () => {
    const config = readJsonc("tsconfig.tests.json");
    const include = readStringArray(config, "include", "tsconfig.tests.json");

    assert.deepEqual(
      include,
      [TESTS_PROJECT_INCLUDE],
      `tsconfig.tests.json must include exactly ["${TESTS_PROJECT_INCLUDE}"] so new suites are covered by default`
    );
  });

  test("the deferred-suite list is shrink-only and free of stale entries", () => {
    const config = readJsonc("tsconfig.tests.json");
    const exclude = readStringArray(config, "exclude", "tsconfig.tests.json");

    assert.ok(
      exclude.includes(E2E_EXCLUDE_ENTRY),
      `tsconfig.tests.json must exclude "${E2E_EXCLUDE_ENTRY}" — it has its own project`
    );

    const deferred = exclude.filter((entry) => entry !== E2E_EXCLUDE_ENTRY);

    const added = nonBaselineDeferrals(deferred);
    assert.deepEqual(
      added,
      [],
      `tsconfig.tests.json defers suites that were not in the ISS-5142 baseline: ${added.join(", ")}. The list is shrink-only — fix the suite's type errors instead of adding it here.`
    );

    const duplicated = deferred.filter(
      (entry, index) => deferred.indexOf(entry) !== index
    );
    assert.deepEqual(
      duplicated,
      [],
      `tsconfig.tests.json lists the same deferred suite more than once: ${duplicated.join(", ")}.`
    );

    const stale = deferred.filter(
      (entry) => !existsSync(path.join(desktopDir, entry))
    );
    assert.deepEqual(
      stale,
      [],
      `tsconfig.tests.json defers suites that no longer exist: ${stale.join(", ")}. Delete the stale entries.`
    );
  });

  test("the shrink-only check rejects a same-count suite swap", () => {
    const swapped = [
      ...DEFERRED_SUITE_BASELINE.slice(1),
      "test/newly-written-suite.test.ts",
    ];
    assert.equal(swapped.length, DEFERRED_SUITE_BASELINE.length);
    assert.deepEqual(nonBaselineDeferrals(swapped), [
      "test/newly-written-suite.test.ts",
    ]);

    assert.deepEqual(
      nonBaselineDeferrals(DEFERRED_SUITE_BASELINE.slice(1)),
      []
    );
  });

  test("the e2e project covers test/e2e with no deferred suites", () => {
    const config = readJsonc("tsconfig.e2e.json");
    const include = readStringArray(config, "include", "tsconfig.e2e.json");

    assert.deepEqual(
      include,
      [E2E_PROJECT_INCLUDE],
      `tsconfig.e2e.json must include exactly ["${E2E_PROJECT_INCLUDE}"]`
    );

    assert.equal(
      config.exclude,
      undefined,
      "tsconfig.e2e.json must not defer any spec — it was landed fully green"
    );
  });

  test("the scripts project covers the whole scripts tree with no deferrals", () => {
    const config = readJsonc(SCRIPTS_PROJECT_CONFIG);
    const include = readStringArray(config, "include", SCRIPTS_PROJECT_CONFIG);

    assert.deepEqual(
      include,
      SCRIPTS_PROJECT_INCLUDE,
      `${SCRIPTS_PROJECT_CONFIG} must include exactly ${JSON.stringify(SCRIPTS_PROJECT_INCLUDE)} so a new script is covered the day it is written`
    );
    assert.equal(
      config.exclude,
      undefined,
      `${SCRIPTS_PROJECT_CONFIG} must not defer any script — it was landed fully green`
    );
  });
});
