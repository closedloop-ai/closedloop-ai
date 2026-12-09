import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "vitest";
import {
  laneConcurrencyFor,
  resolveLaneConcurrency,
  resolveNodeCoverageEnabled,
  resolveTestTimeoutMs,
} from "../scripts/node-test-lane-settings.mjs";

const desktopDir = dirname(
  fileURLToPath(new URL("../package.json", import.meta.url))
);

const PROBE_TIMEOUT_MS = 120_000;

const NEGATIVE_OVERRIDE = "-5";

type ProbedConfig = {
  testTimeout: number;
  hookTimeout: number;
  maxWorkers: number;
  coverage: {
    enabled: boolean;
    provider?: string;
    reportsDirectory?: string;
    include?: unknown;
    reportOnFailure?: boolean;
  };
};

function probeNodeConfig(env: NodeJS.ProcessEnv): ProbedConfig {
  return probeConfigKnobs(
    "./vitest.node.config.ts",
    "{ testTimeout: t.testTimeout, hookTimeout: t.hookTimeout, maxWorkers: t.maxWorkers, coverage: t.coverage }",
    env
  ) as ProbedConfig;
}

function probeConfigKnobs(
  configFile: string,
  select: string,
  env: NodeJS.ProcessEnv
): unknown {
  const result = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx/esm",
      "--input-type=module",
      "-e",
      `const mod = await import(${JSON.stringify(configFile)});const t = mod.default.test;console.log(JSON.stringify(${select}));`,
    ],
    {
      cwd: desktopDir,
      encoding: "utf8",
      env: { ...process.env, ...env },
      timeout: PROBE_TIMEOUT_MS,
    }
  );

  if (result.error !== undefined) {
    throw new Error(
      `failed to spawn the config probe: ${result.error.message}`
    );
  }
  if (result.status !== 0) {
    throw new Error(
      `the config probe exited ${result.status}: ${result.stderr}`
    );
  }

  const lines = result.stdout.split("\n").filter((line) => line.trim() !== "");
  const last = lines.at(-1);
  if (last === undefined) {
    throw new Error(`the config probe printed nothing: ${result.stderr}`);
  }
  return JSON.parse(last) as unknown;
}

describe("both main-process pools resolve one set of lane settings", () => {
  it("clamps a negative NODE_TEST_TIMEOUT_MS on the Vitest lane exactly as the legacy lane does", {
    timeout: PROBE_TIMEOUT_MS,
  }, () => {
    const override = { NODE_TEST_TIMEOUT_MS: NEGATIVE_OVERRIDE };
    const probed = probeNodeConfig(override);
    const legacyLaneTimeoutMs = resolveTestTimeoutMs(override);

    assert.equal(legacyLaneTimeoutMs, 120_000);
    assert.equal(
      probed.testTimeout,
      legacyLaneTimeoutMs,
      `NODE_TEST_TIMEOUT_MS=${NEGATIVE_OVERRIDE} gave Vitest ${probed.testTimeout} and the legacy pool ${legacyLaneTimeoutMs} — vitest.node.config.ts must call resolveTestTimeoutMs() rather than re-deriving the value`
    );
    assert.equal(
      probed.hookTimeout,
      probed.testTimeout,
      "hooks and tests share one cap, so a clamp that reaches only one of them is half a fix"
    );
    assert.equal(
      probed.maxWorkers,
      resolveLaneConcurrency(),
      "the same file's other knob: vitest.node.config.ts must take its maxWorkers from resolveLaneConcurrency()"
    );
  });
});

describe("ISS-7085: the Vitest pool's coverage flag", () => {
  it("is off unless the flag is genuinely set", () => {
    assert.equal(resolveNodeCoverageEnabled({}), false);
    assert.equal(
      resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: "" }),
      false
    );
    assert.equal(
      resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: "   " }),
      false
    );
    assert.equal(
      resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: "0" }),
      false
    );
    for (const off of ["false", "FALSE", "off", "no"]) {
      assert.equal(
        resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: off }),
        false,
        `${off} must not enable the lane`
      );
    }
  });

  it("is on for the values the coverage lane actually sets", () => {
    assert.equal(
      resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: "1" }),
      true
    );
    assert.equal(
      resolveNodeCoverageEnabled({ DESKTOP_NODE_COVERAGE: "true" }),
      true
    );
  });

  it("the config turns coverage on under the flag and off without it", {
    timeout: PROBE_TIMEOUT_MS,
  }, () => {
    const off = probeNodeConfig({ DESKTOP_NODE_COVERAGE: "" });
    assert.equal(
      off.coverage.enabled,
      false,
      "a normal `pnpm test:node` run must not pay for coverage"
    );

    const on = probeNodeConfig({ DESKTOP_NODE_COVERAGE: "1" });
    assert.equal(on.coverage.enabled, true);
  });

  it("declares an EXECUTION-only universe, which is what the node partitions mean", {
    timeout: PROBE_TIMEOUT_MS,
  }, () => {
    const probed = probeNodeConfig({ DESKTOP_NODE_COVERAGE: "1" });

    assert.equal(probed.coverage.provider, "v8");
    assert.equal(probed.coverage.reportsDirectory, "coverage/node-vitest");
    assert.equal(probed.coverage.reportOnFailure, true);
    assert.equal(
      probed.coverage.include,
      undefined,
      "vitest.node.config.ts must not declare coverage.include — see DenominatorKind in report-coverage-lib.mjs"
    );
  });

  it("package.json's coverage lane sets exactly the variable the config reads", () => {
    const scripts = JSON.parse(
      readFileSync(join(desktopDir, "package.json"), "utf8")
    ).scripts as Record<string, string>;

    assert.match(scripts["test:node:coverage"], NODE_COVERAGE_FLAG_PATTERN);
    assert.doesNotMatch(
      scripts["test:node"],
      NODE_COVERAGE_FLAG_PATTERN,
      "the plain node lane must not collect coverage"
    );
  });
});

const NODE_COVERAGE_FLAG_PATTERN = /DESKTOP_NODE_COVERAGE=1/;

describe("ISS-9275: the renderer lane bounds its width from the shared resolver", () => {
  it("declares the same maxWorkers the main-process pools resolve", {
    timeout: PROBE_TIMEOUT_MS,
  }, () => {
    const probed = probeConfigKnobs(
      "./vitest.renderer.config.ts",
      "{ maxWorkers: t.maxWorkers }",
      {}
    ) as { maxWorkers?: number };

    assert.equal(
      probed.maxWorkers,
      resolveLaneConcurrency(),
      "vitest.renderer.config.ts must declare a maxWorkers equal to the width the shared resolver returns; an undefined width here is Vitest's one-worker-per-core default, which is what made this lane's async budgets unreliable"
    );
  });
});

describe("laneConcurrencyFor (ISS-12047)", () => {
  it("keeps the CI widths: every core up to 4, then 4 through 8 cores", () => {
    assert.deepEqual([1, 3, 4, 8, 9].map(laneConcurrencyFor), [1, 3, 4, 4, 4]);
  });

  it("takes half the machine above 8 cores, capped at 8", () => {
    assert.deepEqual([10, 16, 17, 32].map(laneConcurrencyFor), [5, 8, 8, 8]);
  });
});

describe("resolveTestTimeoutMs", () => {
  it("defaults to 120s when NODE_TEST_TIMEOUT_MS is unset", () => {
    assert.equal(resolveTestTimeoutMs({}), 120_000);
  });

  it("falls back to 120s on a zero NODE_TEST_TIMEOUT_MS", () => {
    assert.equal(resolveTestTimeoutMs({ NODE_TEST_TIMEOUT_MS: "0" }), 120_000);
  });

  it("takes a positive NODE_TEST_TIMEOUT_MS as given", () => {
    assert.equal(
      resolveTestTimeoutMs({ NODE_TEST_TIMEOUT_MS: "45000" }),
      45_000
    );
  });
});
