import fs from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids.ts";
import {
  ProfilingArtifactFile,
  ProfilingEnvVar,
} from "../../src/shared/profiling";
import {
  gotoNav,
  launchDesktopApp,
  waitForLocalAgentComponentList,
} from "../e2e/helpers/desktop-app";
import { sortColumnByOptionsMenu } from "../e2e/helpers/grid-column-sort";
import {
  appendMark,
  appendPhase,
  assertCollectorHomesIsolated,
  closeAppForProfileWrite,
  DESKTOP_USER_DATA_DIR_ENV,
  PerfLane,
  PerfSurface,
  requireAbsoluteDirEnv,
  requireSandboxDatabase,
  resolveCollectorHomes,
  WORKLOAD_MARKS_FILE_NAME,
  WORKLOAD_PHASES_FILE_NAME,
  writeRunManifest,
} from "./helpers/perf-run";

const WORKLOAD_TIMEOUT_MS = 5 * 60_000;
const DB_HOST_READY_TIMEOUT_MS = 2 * 60_000;
const STEP_WAIT_MS = 60_000;
const REPRESENTATIVE_SAMPLE_COUNT = 20;
const BRANCHES_LOADING_COPY = "Loading branches...";
const NO_BRANCHES_COPY = "No branches yet";
const NO_MATCHES_COPY = "No matching branches";
const BRANCHES_LIST_CHANNEL = "desktop:shared-branches:list";
const POSITIVE_RESPONSE_BYTES_PATTERN = /"responseBytes":[1-9]\d*/;

const WorkloadStep = {
  NavBranches: "iss-4656-nav-branches",
  PageDataSamples: "iss-9541-page-data-samples",
  RenderSamples: "iss-9541-render-samples",
  DashboardControl: "iss-4656-dashboard-control",
} as const;

const REQUIRED_CAPTURE_ARTIFACTS = [
  ProfilingArtifactFile.MainCpuProfile,
  ProfilingArtifactFile.DbHostCpuProfile,
  ProfilingArtifactFile.DbOps,
  ProfilingArtifactFile.Ipc,
  ProfilingArtifactFile.RenderCommits,
] as const;

test("ISS-4656 Desktop Branches workload", async () => {
  test.setTimeout(WORKLOAD_TIMEOUT_MS);

  const runDir = requireAbsoluteDirEnv(
    ProfilingEnvVar.Dir,
    "Set CLOSEDLOOP_PROFILE_DIR to an ignored .perf run directory."
  );
  const userDataDir = requireAbsoluteDirEnv(
    DESKTOP_USER_DATA_DIR_ENV,
    "Set CLOSEDLOOP_DESKTOP_USER_DATA_DIR to a fresh perf-prepare-dataset sandbox."
  );
  requireSandboxDatabase(userDataDir);
  fs.mkdirSync(runDir, { recursive: true });
  writeRunManifest(runDir, PerfLane.Desktop);

  const collectorHomes = resolveCollectorHomes({ runDir });
  assertCollectorHomesIsolated(collectorHomes, [runDir]);
  const launched = await launchDesktopApp({
    userDataDir,
    keepUserDataDir: true,
    env: {
      ...collectorHomes,
      [ProfilingEnvVar.Dir]: runDir,
      OTEL_SDK_DISABLED: "0",
      CLOSEDLOOP_DESKTOP_TELEMETRY_EGRESS: "0",
    },
  });

  try {
    await gotoNav(launched.page, "dashboard");
    await waitForHeader(launched.page, "Dashboard");
    await waitForLocalAgentComponentList(
      launched.page,
      DB_HOST_READY_TIMEOUT_MS
    );
    await measureStep(
      runDir,
      WorkloadStep.NavBranches,
      PerfSurface.Branches,
      async () => {
        await gotoNav(launched.page, "branches");
        await waitForBranchesSettled(launched.page);
      }
    );
    await measureStep(
      runDir,
      WorkloadStep.PageDataSamples,
      PerfSurface.Branches,
      async () => {
        for (let index = 0; index < REPRESENTATIVE_SAMPLE_COUNT; index += 1) {
          const response = await invokeList(launched.page);
          expect(response.items).toBe(response.total);
        }
      }
    );
    await measureStep(
      runDir,
      WorkloadStep.RenderSamples,
      PerfSurface.Branches,
      async () => {
        for (let index = 0; index < REPRESENTATIVE_SAMPLE_COUNT; index += 1) {
          await sortColumnByOptionsMenu(
            launched.page,
            launched.page,
            "Status",
            index % 2 === 0 ? "ascending" : "descending"
          );
        }
      }
    );
    await measureStep(
      runDir,
      WorkloadStep.DashboardControl,
      PerfSurface.Dashboard,
      async () => {
        await gotoNav(launched.page, "dashboard");
        await waitForHeader(launched.page, "Dashboard");
      }
    );
  } finally {
    await closeAppForProfileWrite(launched);
  }

  assertCaptureArtifacts(runDir);
  assertBranchesListCaptured(runDir);
});

function invokeList(page: Page) {
  return page.evaluate(async () => {
    const response = await window.desktopApi.branchesApi.list({});
    return {
      items: response.items.length,
      total: response.total,
    };
  });
}

async function waitForBranchesSettled(page: Page): Promise<void> {
  await waitForHeader(page, "Branches");
  await expect(
    page.locator('[data-slot="card"]:visible').filter({
      has: page.getByText(BRANCHES_HEADLINE_CARD_LABEL, { exact: true }),
    })
  ).toBeVisible({ timeout: STEP_WAIT_MS });
  await expect(
    page.getByText(BRANCHES_LOADING_COPY, { exact: true })
  ).toHaveCount(0, { timeout: STEP_WAIT_MS });
  await expect(
    page
      .getByRole("grid")
      .or(page.getByRole("table"))
      .or(page.getByText(NO_BRANCHES_COPY, { exact: true }))
      .or(page.getByText(NO_MATCHES_COPY, { exact: true }))
  ).toBeVisible({ timeout: STEP_WAIT_MS });
}

async function waitForHeader(page: Page, label: string): Promise<void> {
  await expect(
    page.locator("header").getByText(label, { exact: true })
  ).toBeVisible({ timeout: STEP_WAIT_MS });
}

async function measureStep(
  runDir: string,
  step: string,
  surface: PerfSurface,
  work: () => Promise<void>
): Promise<void> {
  const startedAt = performance.now();
  const startedAtEpochMs = Date.now();
  await work();
  const ms = performance.now() - startedAt;
  appendMark(runDir, step, ms);
  appendPhase(runDir, {
    surface,
    step,
    ms,
    startedAtEpochMs,
    endedAtEpochMs: Date.now(),
  });
}

function assertCaptureArtifacts(runDir: string): void {
  for (const fileName of [
    WORKLOAD_MARKS_FILE_NAME,
    WORKLOAD_PHASES_FILE_NAME,
    ...REQUIRED_CAPTURE_ARTIFACTS,
  ]) {
    const filePath = path.join(runDir, fileName);
    expect(fs.existsSync(filePath), `${fileName} missing from ${runDir}`).toBe(
      true
    );
    expect(fs.statSync(filePath).size, `${fileName} is empty`).toBeGreaterThan(
      0
    );
  }
}

function assertBranchesListCaptured(runDir: string): void {
  const ipcPath = path.join(runDir, ProfilingArtifactFile.Ipc);
  const capturedList = fs
    .readFileSync(ipcPath, "utf8")
    .split("\n")
    .filter(
      (line) =>
        line.includes(`"channel":"${BRANCHES_LIST_CHANNEL}"`) &&
        POSITIVE_RESPONSE_BYTES_PATTERN.test(line)
    );
  expect(
    capturedList.length,
    `${BRANCHES_LIST_CHANNEL} response bytes missing from ${ipcPath}`
  ).toBeGreaterThanOrEqual(REPRESENTATIVE_SAMPLE_COUNT);
}
