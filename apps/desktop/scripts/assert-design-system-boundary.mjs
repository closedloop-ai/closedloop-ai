// @ts-check
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getAvailableTranspilers } from "dependency-cruiser";
import {
  checkModuleFloor,
  checkTypeScriptVisible,
  formatViolations,
  MODULE_FLOOR,
  tallyViolations,
} from "./assert-design-system-boundary-lib.mjs";

const CRUISE_TARGET = "src";
const CONFIG_PATH = "scripts/dependency-cruiser.config.cjs";

function parseOverrides(argv) {
  const read = (flag) => {
    const index = argv.indexOf(flag);
    return index === -1 ? undefined : argv[index + 1];
  };
  const floor = read("--floor");
  return {
    target: read("--target") ?? CRUISE_TARGET,
    config: read("--config") ?? CONFIG_PATH,
    cwd: read("--cwd"),
    floor: floor === undefined ? MODULE_FLOOR : Number(floor),
  };
}
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.resolve(scriptDir, "..");

/**
 * Absolute path to depcruise's own CLI entry, read from the installed package's
 * `bin` map rather than looked up on PATH or guessed relative to its module
 * entrypoint. Under `pnpm run` node_modules/.bin is on PATH and under a bare
 * `node scripts/assert-design-system-boundary.mjs` it is not, and the package's
 * internal layout is not ours to hardcode — a gate that cannot find its engine
 * must say so, not behave differently depending on how it was started.
 *
 * @returns {string}
 */
function resolveDepcruiseBin() {
  const require = createRequire(import.meta.url);
  let directory = path.dirname(
    fileURLToPath(import.meta.resolve("dependency-cruiser"))
  );
  while (directory !== path.dirname(directory)) {
    const manifestPath = path.join(directory, "package.json");
    if (existsSync(manifestPath)) {
      const manifest = require(manifestPath);
      if (manifest.name === "dependency-cruiser") {
        return path.join(directory, manifest.bin.depcruise);
      }
    }
    directory = path.dirname(directory);
  }
  throw new Error(
    "could not locate the dependency-cruiser package from its own module entrypoint"
  );
}

/**
 * @param {string} reason
 * @returns {never}
 */
function refuse(reason) {
  process.stderr.write(
    `\n✖ design-system boundary gate REFUSED\n\n${reason}\n\n`
  );
  process.exit(1);
}

/**
 * Run the real depcruise CLI and hand back its JSON report.
 *
 * @returns {Promise<{stdout: string, stderr: string, code: number | null}>}
 */
function runDepcruise(overrides) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      [
        resolveDepcruiseBin(),
        overrides.target,
        "--config",
        overrides.config,
        "--output-type",
        "json",
      ],
      { cwd: overrides.cwd ?? desktopRoot, shell: false }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout, stderr, code }));
  });
}

async function main() {
  const overrides = parseOverrides(process.argv.slice(2));
  const visible = checkTypeScriptVisible(getAvailableTranspilers());
  if (!visible.ok) {
    refuse(/** @type {string} */ (visible.reason));
  }

  const { stdout, stderr, code } = await runDepcruise(overrides);
  if (!stdout.trim()) {
    refuse(
      `depcruise produced no report (exit ${code}).\n${stderr || "(no stderr)"}`
    );
  }

  /** @type {{summary: {totalCruised: number, totalDependenciesCruised: number, error: number, violations: {rule: {name: string}, from: string, to: string, via?: {name: string}[]}[]}}} */
  let report;
  try {
    report = JSON.parse(stdout);
  } catch (error) {
    refuse(
      `depcruise's JSON report did not parse (exit ${code}): ${error}\n${stderr}`
    );
  }

  const { summary } = report;
  const floor = checkModuleFloor(summary.totalCruised, overrides.floor);
  if (!floor.ok) {
    refuse(/** @type {string} */ (floor.reason));
  }

  const inspected = `${summary.totalCruised} modules, ${summary.totalDependenciesCruised} dependencies cruised`;
  const { blocking, nonBlocking } = tallyViolations(summary.violations);
  if (blocking + nonBlocking > 0) {
    process.stderr.write(`\n${formatViolations(summary.violations)}\n`);
  }
  if (blocking > 0) {
    process.stderr.write(
      `\nx ${blocking} blocking dependency violations (${inspected}).\n\n`
    );
    process.exit(1);
  }
  if (nonBlocking > 0) {
    process.stdout.write(
      `\n! ${nonBlocking} non-blocking dependency violations, 0 blocking (${inspected})\n`
    );
    return;
  }

  process.stdout.write(`✔ no dependency violations found (${inspected})\n`);
}

main().catch((error) => {
  refuse(
    `the boundary cruise threw before it could report:\n${error?.stack ?? error}`
  );
});
