import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type * as DesktopE2eCoverage from "./desktop-e2e-coverage";
import {
  type ElectronLaunchOptions,
  preflightElectronLaunch,
} from "./electron-launch-preflight";
export const HARNESS_LAUNCH_FAILURE_MARKER = "harness_launch_failure";

export const HARNESS_LAUNCH_FAILURE_HEADLINE = `${HARNESS_LAUNCH_FAILURE_MARKER}: the Electron app did not come up (cause: UNKNOWN — Playwright reports no stderr and no exit code for a failed launch).`;

export async function launchElectronOrExplain<T>(
  launchOptions: ElectronLaunchOptions,
  launch: (options: ElectronLaunchOptions) => Promise<T>
): Promise<T> {
  const prepared = preflightElectronLaunch(launchOptions);
  const coverageDir = process.env[DESKTOP_E2E_COVERAGE_DIR_ENV];
  if (coverageDir) {
    return await launchWithCoverage(prepared, launch, coverageDir);
  }
  try {
    return await launch(prepared);
  } catch (error) {
    throw new Error(harnessLaunchFailureMessage(error), { cause: error });
  }
}

function harnessLaunchFailureMessage(error: unknown): string {
  const reported = error instanceof Error ? error.message : String(error);
  return `${HARNESS_LAUNCH_FAILURE_HEADLINE}\n  playwright: ${reported}`;
}

export const WINDOWLESS_EXIT_HEADLINE = `${HARNESS_LAUNCH_FAILURE_MARKER}: the Electron app launched and then exited before opening a window.`;

export type ExitObservableChild = {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  once(event: "exit", listener: ChildExitListener): unknown;
  off(event: "exit", listener: ChildExitListener): unknown;
};

type ChildExitListener = (
  code: number | null,
  signal: NodeJS.Signals | null
) => void;

export async function firstWindowOrExplainExit<T>(
  window: Promise<T>,
  child: ExitObservableChild | undefined
): Promise<T> {
  if (child === undefined) {
    return await window;
  }
  const already = describeExit(child.exitCode, child.signalCode);
  if (already !== null) {
    suppressRejection(window);
    throw new Error(windowlessExitMessage(already));
  }
  let onExit: ChildExitListener | undefined;
  const exited = new Promise<never>((_resolve, reject) => {
    onExit = (code, signal) => {
      reject(new Error(windowlessExitMessage(describeExit(code, signal))));
    };
    child.once("exit", onExit);
  });
  try {
    return await Promise.race([window, exited]);
  } finally {
    if (onExit !== undefined) {
      child.off("exit", onExit);
    }
    suppressRejection(window);
    suppressRejection(exited);
  }
}

function describeExit(
  code: number | null,
  signal: NodeJS.Signals | null
): string | null {
  if (signal !== null) {
    return `killed by ${signal}`;
  }
  if (code !== null) {
    return `exit code ${code}`;
  }
  return null;
}

function windowlessExitMessage(exit: string | null): string {
  return `${WINDOWLESS_EXIT_HEADLINE}\n  electron: ${exit ?? "exit reason unavailable"}`;
}

function suppressRejection(promise: Promise<unknown>): void {
  promise.catch(() => undefined);
}

export const DESKTOP_E2E_COVERAGE_DIR_ENV = "DESKTOP_E2E_COVERAGE_DIR";

async function launchWithCoverage<T>(
  prepared: ElectronLaunchOptions,
  launch: (options: ElectronLaunchOptions) => Promise<T>,
  coverageDir: string
): Promise<T> {
  let coverage: typeof DesktopE2eCoverage | null = null;
  let failure = "";
  try {
    coverage = await import("./desktop-e2e-coverage");
  } catch (error) {
    failure = `import: ${error instanceof Error ? error.message : String(error)}`;
  }
  const session = coverage?.prepareCoverageLaunch(prepared, coverageDir) ?? {
    options: prepared,
    launch: null,
    error: failure,
  };
  let launched: T;
  try {
    launched = await launch(session.options);
  } catch (error) {
    throw new Error(harnessLaunchFailureMessage(error), { cause: error });
  }
  if (!(coverage && session.launch)) {
    await recordUninstrumentedLaunch(
      coverageDir,
      session.error ?? "not instrumented"
    );
    return launched;
  }
  if (typeof launched === "object" && launched !== null) {
    closeBudgets.set(launched, coverage.DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS);
  }
  coverage.extendTestTimeout();
  return coverage.instrumentCoverageApp(launched, session.launch);
}

export const UNINSTRUMENTED_LAUNCH_DIR = "incomplete";

async function recordUninstrumentedLaunch(
  coverageDir: string,
  reason: string
): Promise<void> {
  let identity: { testId: string; retry: number; file: string } | null = null;
  try {
    const { test } = await import("@playwright/test");
    const info = test.info();
    identity = { testId: info.testId, retry: info.retry, file: info.file };
  } catch {
    identity = null;
  }
  try {
    const dir = path.join(coverageDir, UNINSTRUMENTED_LAUNCH_DIR);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(
        dir,
        `uninstrumented-${process.pid}-${Date.now()}-${randomUUID()}.json`
      ),
      JSON.stringify({ kind: "uninstrumented", ...identity, reason })
    );
  } catch (error) {
    console.log(
      `[desktop-e2e-coverage] uninstrumented launch not recorded (${reason}): ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

const closeBudgets = new WeakMap<object, number>();

export function harnessCloseTimeoutMs(app: object, baseMs: number): number {
  return baseMs + (closeBudgets.get(app) ?? 0);
}
