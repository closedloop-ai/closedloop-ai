import { spawn } from "node:child_process";
import { stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getPackagingStageRoot } from "./packaging-stage-path.mjs";
import {
  classifyMacSigningEnv,
  classifyRetryableMacSigningFailure,
  MacSigningMode,
  macSigningFailureMessage,
} from "./run-electron-builder-lib.mjs";

const OUTPUT_TAIL_LIMIT_CHARS = 64 * 1024;

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const appDir = path.resolve(scriptDir, "..");
const stageRoot = getPackagingStageRoot();

await stat(stageRoot).catch(() => {
  throw new Error(
    "Packaging app is missing. Run `pnpm stage:package` before invoking electron-builder."
  );
});

const target = process.platform === "linux" ? "--linux" : "--mac";
const macSigning = classifyMacSigningEnv(target === "--mac" ? process.env : {});
if (macSigning.mode === MacSigningMode.Misconfigured) {
  throw new Error(macSigningFailureMessage(macSigning.emptyDefined));
}

const electronBuilderArgs = [
  target,
  "--config",
  "electron-builder.yml",
  `-c.directories.app=${stageRoot}`,
  ...process.argv.slice(2),
];

let result = await runElectronBuilder(electronBuilderArgs);

const retryableFailure =
  typeof result.status === "number" && result.status !== 0
    ? classifyRetryableMacSigningFailure(result.output)
    : null;

if (retryableFailure) {
  console.warn(
    `::warning title=Desktop signing retried::${retryableFailure} failure on the first packaging attempt; retrying once (PRD-707 FR2). A rising rate here means the signing dependency is degrading, not that this build is unhealthy.`
  );
  result = await runElectronBuilder(electronBuilderArgs);
}

process.exitCode = result.status ?? 1;

/**
 * Run electron-builder once, streaming its output through so a multi-minute
 * packaging run still logs live, while keeping a bounded tail of each stream to
 * classify a failure with.
 *
 * The stream is piped rather than inherited because a failure cannot be
 * classified from an exit code. Under Actions that changes nothing — stdout is
 * already a pipe there — but a developer running this straight from a terminal
 * loses electron-builder's TTY colour and progress rendering. That is the price
 * of the classification, and it is the only reason to pay it.
 *
 * @param {readonly string[]} args
 * @returns {Promise<{ status: number | null, output: string }>}
 */
function runElectronBuilder(args) {
  const child = spawn("electron-builder", [...args], {
    cwd: appDir,
    stdio: ["inherit", "pipe", "pipe"],
  });

  child.stdout.pipe(process.stdout, { end: false });
  child.stderr.pipe(process.stderr, { end: false });

  let stdoutTail = "";
  let stderrTail = "";
  child.stdout.on("data", (chunk) => {
    stdoutTail = boundedTail(stdoutTail, chunk);
  });
  child.stderr.on("data", (chunk) => {
    stderrTail = boundedTail(stderrTail, chunk);
  });

  return new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("close", (status) =>
      resolve({ status, output: `${stdoutTail}\n${stderrTail}` })
    );
  });
}

/**
 * Append a chunk to a tail, keeping the last {@link OUTPUT_TAIL_LIMIT_CHARS}.
 *
 * @param {string} tail
 * @param {Buffer} chunk
 * @returns {string}
 */
function boundedTail(tail, chunk) {
  return (tail + chunk.toString("utf8")).slice(-OUTPUT_TAIL_LIMIT_CHARS);
}
