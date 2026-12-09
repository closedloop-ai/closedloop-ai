import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { DEFAULT_BOOT_IMPORT_WATCHDOG_MS } from "../../src/main/collectors/engine/boot-import-watchdog";
import {
  ProfilingArtifactFile,
  ProfilingEnvVar,
} from "../../src/shared/profiling";
import { gotoNav, launchDesktopApp } from "../e2e/helpers/desktop-app";
import {
  BOOT_TO_SESSIONS_STEP,
  IMPORT_COMPLETION_STEP,
  importNeverSettledMessage,
  resolveSettleAtMs,
  surfaceWaitFailureMessage,
} from "./helpers/import-lane";
import {
  appendJsonlRow,
  appendMark,
  assertCollectorHomesIsolated,
  closeAppForProfileWrite,
  DESKTOP_DB_FILE_NAME,
  DESKTOP_SETTINGS_FILE_NAME,
  DESKTOP_USER_DATA_DIR_ENV,
  PerfLane,
  requireAbsoluteDirEnv,
  resolveCollectorHomes,
  TIMEOUT_STEP_SUFFIX,
  WORKLOAD_MARKS_FILE_NAME,
  writeRunManifest,
} from "./helpers/perf-run";

const IMPORT_PROGRESS_FILE_NAME = "import-progress.jsonl";

const SANDBOX_CLAUDE_PROJECTS_PATH = path.join("claude", "projects");

const IMPORT_USER_DATA_DIR_NAME = "import-userdata";

const IMPORT_STORE_SHAPE_ENV = "CLOSEDLOOP_PERF_IMPORT_STORE";

const ImportStoreShape = {
  Empty: "empty",
  Populated: "populated",
} as const;
type ImportStoreShape =
  (typeof ImportStoreShape)[keyof typeof ImportStoreShape];

const IMPORT_POLL_INTERVAL_MS = 5000;

const IMPORT_STABLE_POLL_COUNT = 3;

const BOOT_WAIT_MS = 120_000;

const IMPORT_WATCHDOG_MS = DEFAULT_BOOT_IMPORT_WATCHDOG_MS;

const IMPORT_OBSERVATION_MS = IMPORT_WATCHDOG_MS + BOOT_WAIT_MS;

const WORKLOAD_TIMEOUT_MS = IMPORT_OBSERVATION_MS + 10 * 60_000;

const SESSIONS_NAV_ID = "sessions";
const SESSIONS_NAV_LABEL = "Sessions";

type RuntimeStatusWindow = Window & {
  desktopApi?: { getRuntimeStatus?: () => Promise<unknown> };
};

const BOOT_IMPORT_STATUS_SCHEMA = z.object({
  ingest: z.object({ complete: z.boolean(), timedOut: z.boolean() }),
});

type StableWindow = {
  count: number;
  startedAtMs: number;
  samples: number;
};

test("desktop boot-import workload", async () => {
  test.setTimeout(WORKLOAD_TIMEOUT_MS);

  const runDir = requireAbsoluteDirEnv(
    ProfilingEnvVar.Dir,
    "Set it to the run directory, e.g. .perf/runs/<utc-stamp>-desktop-import/ (the `just profile-desktop-import` target creates and exports it)."
  );
  const sandboxDir = requireAbsoluteDirEnv(
    DESKTOP_USER_DATA_DIR_ENV,
    "Set it to a sandbox built by `node apps/desktop/scripts/perf-prepare-dataset.mjs --with-transcripts <n>`."
  );
  requireSandboxTranscripts(sandboxDir);

  const storeShape = resolveImportStoreShape();
  fs.mkdirSync(runDir, { recursive: true });
  writeRunManifest(runDir, PerfLane.DesktopImport, { storeShape });

  const collectorHomes = resolveCollectorHomes({
    runDir,
    transcriptSourceDir: sandboxDir,
  });
  assertCollectorHomesIsolated(collectorHomes, [sandboxDir, runDir]);

  const userDataDir = createImportProfile(sandboxDir, runDir, storeShape);
  console.info(`[perf] measuring the ${storeShape} local-store shape.`);

  const launchedAt = performance.now();
  const launched = await launchDesktopApp({
    userDataDir,
    keepUserDataDir: true,
    env: { ...collectorHomes, [ProfilingEnvVar.Dir]: runDir },
  });

  try {
    await waitForSessionsSurface(launched.page, runDir, launchedAt);
    await measureImportCompletion(
      launched.page,
      runDir,
      launchedAt,
      storeShape
    );
  } finally {
    await closeAppForProfileWrite(launched);
  }

  assertCaptureArtifacts(runDir);
});

async function measureImportCompletion(
  page: Page,
  runDir: string,
  launchedAt: number,
  storeShape: ImportStoreShape
): Promise<void> {
  const dbPath = path.join(
    runDir,
    IMPORT_USER_DATA_DIR_NAME,
    DESKTOP_DB_FILE_NAME
  );
  let window: StableWindow | null = null;
  let pollIndex = 0;
  let previousCount: number | null = null;
  let firstCountChangeAtMs: number | null = null;
  let bootImportEnded = false;

  while (performance.now() - launchedAt < IMPORT_OBSERVATION_MS) {
    pollIndex += 1;
    const sessions = readSessionCount(dbPath);
    bootImportEnded = await hasBootImportEnded(page);
    const elapsedMs = performance.now() - launchedAt;
    appendJsonlRow(runDir, IMPORT_PROGRESS_FILE_NAME, {
      poll: pollIndex,
      elapsedMs,
      sessions,
      bootImportEnded,
      storeShape,
      ts: Date.now(),
    });
    console.info(
      `[perf] poll ${pollIndex} @ ${Math.round(elapsedMs)}ms — ${sessions ?? "db unavailable"} sessions, boot import ${bootImportEnded ? "ended" : "running"}`
    );

    if (
      firstCountChangeAtMs === null &&
      previousCount !== null &&
      sessions !== null &&
      sessions !== previousCount
    ) {
      firstCountChangeAtMs = elapsedMs;
    }
    previousCount = sessions ?? previousCount;
    window = advanceStableWindow(window, sessions, elapsedMs);

    if (
      window &&
      window.samples >= IMPORT_STABLE_POLL_COUNT &&
      bootImportEnded
    ) {
      const settledAtMs = resolveSettleAtMs({
        stableWindowStartedAtMs: window.startedAtMs,
        firstCountChangeAtMs,
        observedAtMs: elapsedMs,
      });
      appendMark(runDir, IMPORT_COMPLETION_STEP, settledAtMs);
      console.info(
        `[perf] import settled at ${Math.round(settledAtMs)}ms with ${window.count} sessions${firstCountChangeAtMs === null ? " (the count never moved; timed from the app's own boot-import end)" : ""}.`
      );
      return;
    }

    await page.waitForTimeout(IMPORT_POLL_INTERVAL_MS);
  }

  const observedMs = performance.now() - launchedAt;
  appendMark(
    runDir,
    `${IMPORT_COMPLETION_STEP}${TIMEOUT_STEP_SUFFIX}`,
    observedMs
  );
  console.warn(
    `[perf] ${importNeverSettledMessage({
      observedMs,
      countStillChanging: !(
        window && window.samples >= IMPORT_STABLE_POLL_COUNT
      ),
      bootImportEnded,
    })}`
  );
}

async function hasBootImportEnded(page: Page): Promise<boolean> {
  const raw = await page
    .evaluate(
      () =>
        (window as RuntimeStatusWindow).desktopApi?.getRuntimeStatus?.() ?? null
    )
    .catch(() => null);
  const parsed = BOOT_IMPORT_STATUS_SCHEMA.safeParse(raw);
  if (!parsed.success) {
    return false;
  }
  return parsed.data.ingest.complete || parsed.data.ingest.timedOut;
}

function advanceStableWindow(
  current: StableWindow | null,
  count: number | null,
  elapsedMs: number
): StableWindow | null {
  if (count === null || count === 0) {
    return null;
  }
  if (current && current.count === count) {
    return { ...current, samples: current.samples + 1 };
  }
  return { count, startedAtMs: elapsedMs, samples: 1 };
}

function readSessionCount(dbPath: string): number | null {
  if (!fs.existsSync(dbPath)) {
    return null;
  }
  let db: DatabaseSync | null = null;
  try {
    db = new DatabaseSync(dbPath, { readOnly: true });
    const row = db.prepare("SELECT COUNT(*) AS count FROM sessions").get();
    const count = row?.count;
    if (typeof count === "number" || typeof count === "bigint") {
      return Number(count);
    }
    return null;
  } catch {
    return null;
  } finally {
    db?.close();
  }
}

async function waitForSessionsSurface(
  page: Page,
  runDir: string,
  launchedAt: number
): Promise<void> {
  const sessionsHeader = page
    .locator("header")
    .getByText(SESSIONS_NAV_LABEL, { exact: true });
  try {
    await gotoNav(page, SESSIONS_NAV_ID);
    await expect(sessionsHeader).toBeVisible({ timeout: BOOT_WAIT_MS });
  } catch (cause) {
    throw new Error(await describeSurfaceWaitFailure(page), { cause });
  }
  appendMark(runDir, BOOT_TO_SESSIONS_STEP, performance.now() - launchedAt);
}

async function describeSurfaceWaitFailure(page: Page): Promise<string> {
  const headings = await page
    .getByRole("heading")
    .allInnerTexts()
    .catch(() => []);
  return surfaceWaitFailureMessage({ headings }, BOOT_WAIT_MS);
}

function createImportProfile(
  sandboxDir: string,
  runDir: string,
  storeShape: ImportStoreShape
): string {
  const userDataDir = path.join(runDir, IMPORT_USER_DATA_DIR_NAME);
  if (fs.existsSync(userDataDir)) {
    fs.rmSync(userDataDir, { recursive: true, force: true });
  }
  fs.mkdirSync(userDataDir, { recursive: true });

  const sandboxSettings = path.join(sandboxDir, DESKTOP_SETTINGS_FILE_NAME);
  if (fs.existsSync(sandboxSettings)) {
    fs.copyFileSync(
      sandboxSettings,
      path.join(userDataDir, DESKTOP_SETTINGS_FILE_NAME)
    );
  }
  if (storeShape === ImportStoreShape.Populated) {
    seedPopulatedStore(sandboxDir, userDataDir);
  }
  return userDataDir;
}

function seedPopulatedStore(sandboxDir: string, userDataDir: string): void {
  const snapshot = path.join(sandboxDir, DESKTOP_DB_FILE_NAME);
  if (!fs.existsSync(snapshot)) {
    throw new Error(
      `No store snapshot at ${snapshot}. The ${ImportStoreShape.Populated} shape measures an import against an existing store, so it needs the snapshot the dataset CLI writes; rebuild the sandbox with \`node apps/desktop/scripts/perf-prepare-dataset.mjs\`.`
    );
  }
  fs.copyFileSync(snapshot, path.join(userDataDir, DESKTOP_DB_FILE_NAME));
}

function resolveImportStoreShape(): ImportStoreShape {
  const raw = process.env[IMPORT_STORE_SHAPE_ENV];
  if (raw === undefined || raw === "") {
    return ImportStoreShape.Empty;
  }
  const known = Object.values(ImportStoreShape).find((shape) => shape === raw);
  if (!known) {
    throw new Error(
      `${IMPORT_STORE_SHAPE_ENV}=${raw} is not a store shape. Use ${Object.values(ImportStoreShape).join(" or ")}.`
    );
  }
  return known;
}

function assertCaptureArtifacts(runDir: string): void {
  const marksPath = path.join(runDir, WORKLOAD_MARKS_FILE_NAME);
  expect(
    fs.existsSync(marksPath),
    `${WORKLOAD_MARKS_FILE_NAME} should have been written to ${runDir}`
  ).toBe(true);

  for (const fileName of [
    ProfilingArtifactFile.DbHostCpuProfile,
    ProfilingArtifactFile.DbOps,
  ]) {
    const filePath = path.join(runDir, fileName);
    expect(
      fs.existsSync(filePath),
      `${fileName} missing from ${runDir} — the profiling instrumentation did not run. Confirm ${ProfilingEnvVar.Dir} reached the app.`
    ).toBe(true);
    expect(
      fs.statSync(filePath).size,
      `${fileName} is empty — capture started but never flushed.`
    ).toBeGreaterThan(0);
  }
}

function requireSandboxTranscripts(sandboxDir: string): void {
  const projectsDir = path.join(sandboxDir, SANDBOX_CLAUDE_PROJECTS_PATH);
  if (!fs.existsSync(projectsDir)) {
    throw new Error(
      `No transcripts at ${projectsDir}. The import lane needs a dataset built with ` +
        "`node apps/desktop/scripts/perf-prepare-dataset.mjs --with-transcripts <n>`; " +
        "a sandbox without transcripts has nothing to import."
    );
  }
}
