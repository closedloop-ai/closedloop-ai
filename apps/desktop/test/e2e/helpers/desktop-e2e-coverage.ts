import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "@playwright/test";
import { z } from "zod";
import {
  checkoutRootFor,
  type FaultKnobs,
  faultKnobsFor,
  QUALIFICATION_DIR_ENV,
  QUALIFICATION_KNOBS_ENV,
} from "./desktop-e2e-coverage-qualification";
import {
  CHECKOUT_ROOT,
  COVERAGE_LAUNCH_STATUS_FORMAT,
  DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
  RAW_DIR,
  reduceLaunchInto,
  TESTS_DIR,
  UNATTRIBUTED,
} from "./desktop-e2e-coverage-reduce";
import type { ElectronLaunchOptions } from "./electron-launch-preflight";

const PLAN_MS = 1000;
export const COVERAGE_MAIN_TAKE_CAP_MS = 2000;
export const COVERAGE_TAKE_CAP_MAX_MS = 6000;
const EVALUATE_SLACK_MS = 500;
export const DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS =
  PLAN_MS +
  COVERAGE_MAIN_TAKE_CAP_MS +
  COVERAGE_TAKE_CAP_MAX_MS +
  EVALUATE_SLACK_MS;
const E2E_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
export const COVERAGE_MAIN_PRELOAD = path.join(
  E2E_DIR,
  "helpers",
  "desktop-e2e-coverage-main-preload.cjs"
);
export const COVERAGE_RENDERER_DIR_ENV = "DESKTOP_E2E_COVERAGE_RENDERER_DIR";
export const COVERAGE_LAUNCH_ENV = "DESKTOP_E2E_COVERAGE_LAUNCH";

export type CoverageTestIdentity = {
  testId: string;
  retry: number;
  file: string;
  title: string;
};

export type CoverageLaunch = {
  launch: string;
  rawDir: string;
  outDir: string;
  identity: CoverageTestIdentity | null;
  knobs: FaultKnobs;
  checkoutRoot: string;
};

type AppLike = {
  on(event: string, listener: (arg: never) => void): unknown;
  close(): Promise<void>;
  evaluate(fn: (...args: never[]) => unknown, arg?: unknown): Promise<unknown>;
};
type LaunchStatus = {
  format: typeof COVERAGE_LAUNCH_STATUS_FORMAT;
  instrument: string;
  launch: string;
  test: CoverageTestIdentity | null;
  windowsSeen: number;
  windowsWritten: number;
  windowsFailed: never[];
  main: string;
  closeMs: number | null;
  errors: string[];
  faultKnobs: FaultKnobs;
};
type PreloadGlobals = {
  __desktopE2eCoverageFlushPlan?: () => { budgetMs: number };
  __desktopE2eCoverageFlush?: (
    plannedMs: number
  ) => Promise<{ mainTakeFile: string | null }>;
};

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function within<T>(
  promise: Promise<T>,
  ms: number,
  what: string
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new FlushCapError(`${what} took more than ${ms} ms`)),
          ms
        );
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
  fs.renameSync(`${file}.tmp`, file);
}

export function currentTestIdentity(): CoverageTestIdentity | null {
  try {
    const info = test.info();
    return {
      testId: info.testId,
      retry: info.retry,
      file: info.file,
      title: info.titlePath.join(" > "),
    };
  } catch {
    return null;
  }
}

export function specSlug(file: string): string {
  const relative = path.relative(E2E_DIR, file).split(path.sep).join("/");
  const safe = relative.startsWith("..") ? path.basename(file) : relative;
  return safe.replaceAll("/", "__");
}

export function launchGroup(identity: CoverageTestIdentity | null): string {
  if (identity === null) {
    return UNATTRIBUTED;
  }
  return path.join(
    specSlug(identity.file),
    `${identity.testId}-r${identity.retry}`
  );
}

export function prepareCoverageLaunch(
  options: ElectronLaunchOptions,
  coverageDir: string,
  identity: CoverageTestIdentity | null = currentTestIdentity()
): {
  options: ElectronLaunchOptions;
  launch: CoverageLaunch | null;
  error?: string;
} {
  try {
    const launch = `${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}`;
    const group = launchGroup(identity);
    const rawDir = path.join(coverageDir, RAW_DIR, group, launch);
    fs.mkdirSync(path.join(rawDir, "main"), { recursive: true });
    fs.mkdirSync(path.join(rawDir, "renderer"), { recursive: true });
    const env: Record<string, string> = {
      ...(options.env ?? (process.env as Record<string, string>)),
      NODE_V8_COVERAGE: path.join(rawDir, "main"),
      [COVERAGE_RENDERER_DIR_ENV]: path.join(rawDir, "renderer"),
      [COVERAGE_LAUNCH_ENV]: launch,
    };
    const knobs = faultKnobsFor(rawDir, process.env);
    Reflect.deleteProperty(env, QUALIFICATION_DIR_ENV);
    Reflect.deleteProperty(env, QUALIFICATION_KNOBS_ENV);
    if (Object.keys(knobs).length > 0) {
      env[QUALIFICATION_DIR_ENV] = process.env[QUALIFICATION_DIR_ENV] ?? "";
      env[QUALIFICATION_KNOBS_ENV] = JSON.stringify(knobs);
    }
    return {
      options: {
        ...options,
        args: ["-r", COVERAGE_MAIN_PRELOAD, ...(options.args ?? [])],
        env,
      },
      launch: {
        launch,
        rawDir,
        outDir: path.join(coverageDir, TESTS_DIR, group),
        identity,
        knobs,
        checkoutRoot: checkoutRootFor(rawDir, process.env, CHECKOUT_ROOT),
      },
    };
  } catch (error) {
    return { options, launch: null, error: `prepare: ${describe(error)}` };
  }
}

export function extendTestTimeout(
  info: {
    timeout: number;
    setTimeout(ms: number): void;
  } | null = runningTestInfo()
): void {
  if (info && info.timeout > 0) {
    info.setTimeout(info.timeout + DESKTOP_E2E_COVERAGE_FLUSH_BUDGET_MS);
  }
}

function runningTestInfo(): {
  timeout: number;
  setTimeout(ms: number): void;
} | null {
  try {
    return test.info();
  } catch {
    return null;
  }
}

async function flushThroughPreload(app: AppLike): Promise<string | null> {
  const plan = await within(
    app.evaluate((() =>
      (
        globalThis as PreloadGlobals
      ).__desktopE2eCoverageFlushPlan?.()) as never),
    PLAN_MS,
    "planning the flush"
  );
  const planned = flushPlanSchema.safeParse(plan);
  const budgetMs = planned.success
    ? Math.min(
        planned.data.budgetMs,
        COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS
      )
    : COVERAGE_MAIN_TAKE_CAP_MS + COVERAGE_TAKE_CAP_MAX_MS;
  const result = await within(
    app.evaluate(
      ((_electron: unknown, plannedMs: number) =>
        (globalThis as PreloadGlobals).__desktopE2eCoverageFlush?.(
          plannedMs
        )) as never,
      budgetMs
    ),
    budgetMs + EVALUATE_SLACK_MS,
    "flushing coverage"
  );
  return typeof result === "object" &&
    result !== null &&
    "mainTakeFile" in result &&
    typeof result.mainTakeFile === "string"
    ? result.mainTakeFile
    : null;
}

export function instrumentCoverageApp<T>(
  launched: T,
  launch: CoverageLaunch | null
): T {
  if (launch === null) {
    return launched;
  }
  const app = launched as unknown as AppLike;
  const status: LaunchStatus = {
    format: COVERAGE_LAUNCH_STATUS_FORMAT,
    instrument: DESKTOP_E2E_COVERAGE_INSTRUMENT_VERSION,
    launch: launch.launch,
    test: launch.identity,
    windowsSeen: 0,
    windowsWritten: 0,
    windowsFailed: [],
    main: "not taken",
    closeMs: null,
    errors: [],
    faultKnobs: launch.knobs,
  };
  const statusFile = path.join(launch.rawDir, "launch.json");
  let reduceState: "none" | "scheduled" | "failed" = "none";
  const save = (): void => {
    if (reduceState === "scheduled") {
      return;
    }
    try {
      writeJson(statusFile, status);
    } catch {}
  };
  const reduce = (): void => {
    if (reduceState !== "none") {
      return;
    }
    reduceState = "scheduled";
    setImmediate(() => {
      try {
        if (launch.knobs.deleteAllMainFiles) {
          fs.rmSync(path.join(launch.rawDir, "main"), {
            recursive: true,
            force: true,
          });
        }
        reduceLaunchInto(launch.rawDir, launch.outDir, launch.checkoutRoot);
      } catch (error) {
        reduceState = "failed";
        status.errors.push(`reduce: ${describe(error)}`);
        save();
      }
    });
  };
  try {
    app.on("close", reduce as (arg: never) => void);
  } catch (error) {
    status.errors.push(`setup: ${describe(error)}`);
  }
  save();
  const originalClose = app.close.bind(app);
  let flushed: Promise<void> | null = null;
  const flush = async (): Promise<void> => {
    if (launch.knobs.skipFlush) {
      return;
    }
    const began = Date.now();
    try {
      const takeFile = await flushThroughPreload(app);
      status.main =
        takeFile === null ? "failed: the main take wrote no file" : "taken";
    } catch (error) {
      logCap(error, launch.launch);
      status.main = `failed: ${describe(error)}`;
    }
    status.closeMs = Date.now() - began;
    save();
  };
  app.close = async (): Promise<void> => {
    if (reduceState !== "none") {
      return await originalClose();
    }
    flushed ??= flush().catch((error: unknown) => {
      status.errors.push(`flush: ${describe(error)}`);
    });
    await flushed;
    const quitBegan = Date.now();
    try {
      return await originalClose();
    } finally {
      console.log(
        `[desktop-e2e-coverage] close: flush ${status.closeMs ?? "n/a"} ms, quit ${Date.now() - quitBegan} ms (launch ${launch.launch})`
      );
      reduce();
    }
  };
  return launched;
}

class FlushCapError extends Error {}

function logCap(error: unknown, launch: string): void {
  if (error instanceof FlushCapError) {
    console.log(
      `[desktop-e2e-coverage] flush cap hit: ${error.message} (launch ${launch})`
    );
  }
}

const flushPlanSchema = z.object({ budgetMs: z.number().nonnegative() });
