import fs from "node:fs";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import { DateRange } from "@repo/app/shared/lib/format-utils.ts";
import {
  PROFILING_RENDERER_BUILD_ENABLED_VALUE,
  ProfilingArtifactFile,
  ProfilingEnvVar,
} from "../../src/shared/profiling";
import {
  gotoNav,
  launchDesktopApp,
  openDetailFromList,
} from "../e2e/helpers/desktop-app";
import { seedSignedOutDesktopWindow } from "../e2e/helpers/remembered-desktop-window";
import {
  appendMark,
  appendPhase,
  assertCollectorHomesIsolated,
  closeAppForProfileWrite,
  DESKTOP_USER_DATA_DIR_ENV,
  describeError,
  PerfLane,
  PerfSurface,
  requireAbsoluteDirEnv,
  requireSandboxSessions,
  resolveCollectorHomes,
  TIMEOUT_STEP_SUFFIX,
  WORKLOAD_MARKS_FILE_NAME,
  WORKLOAD_PHASES_FILE_NAME,
  writeRunManifest,
} from "./helpers/perf-run";

const PAGINATE_STEP_COUNT = 5;

const STEP_WAIT_MS = 180_000;

const WORKLOAD_TIMEOUT_MS = 20 * 60_000;

const WorkloadNav = {
  Dashboard: { id: "dashboard", label: "Dashboard" },
  Sessions: { id: "sessions", label: "Sessions" },
  Branches: { id: "branches", label: "Branches" },
  Agents: { id: "agents", label: "Agents" },
  Insights: { id: "insights", label: "Insights" },
} as const;

const WorkloadStep = {
  BootToDashboard: "boot-to-dashboard",
  NavSessions: "nav-sessions",
  OpenSessionDetail: "open-session-detail",
  NavBranches: "nav-branches",
  NavAgents: "nav-agents",
  NavInsights: "nav-insights",
  ReturnDashboard: "return-dashboard",
} as const;

const AGENTS_SEARCH_LABEL = LIST_TOOLBAR_SEARCH_LABEL;

const VISIBLE_SESSION_ROW_LINK = 'a[href^="#/sessions/"]:visible';
const VISIBLE_SCROLL_BAND = '[data-testid="grid-table-scroll-band"]:visible';

const ARIA_HEADER_ROW_COUNT = 1;

const REQUIRED_CAPTURE_ARTIFACTS = [
  ProfilingArtifactFile.MainCpuProfile,
  ProfilingArtifactFile.DbHostCpuProfile,
  ProfilingArtifactFile.DbOps,
  ProfilingArtifactFile.Ipc,
  ProfilingArtifactFile.RenderCommits,
] as const;

test("desktop sessions workload", async () => {
  test.setTimeout(WORKLOAD_TIMEOUT_MS);

  const runDir = requireAbsoluteDirEnv(
    ProfilingEnvVar.Dir,
    "Set it to the run directory, e.g. .perf/runs/<utc-stamp>-desktop/ (the `just profile-desktop` target creates and exports it)."
  );
  const userDataDir = requireAbsoluteDirEnv(
    DESKTOP_USER_DATA_DIR_ENV,
    "Set it to a sandbox built by `node apps/desktop/scripts/perf-prepare-dataset.mjs`."
  );
  requireSandboxSessions(userDataDir);

  fs.mkdirSync(runDir, { recursive: true });
  writeRunManifest(runDir, PerfLane.Desktop);

  const collectorHomes = resolveCollectorHomes({ runDir });
  assertCollectorHomesIsolated(collectorHomes, [runDir]);

  const bootStartedAt = performance.now();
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
    await runSessionsRoute(launched.page, runDir, bootStartedAt);
  } finally {
    await closeAppForProfileWrite(launched);
  }

  assertCaptureArtifacts(runDir);
});

async function runSessionsRoute(
  page: Page,
  runDir: string,
  bootStartedAt: number
): Promise<void> {
  await seedSignedOutDesktopWindow(page, DateRange.AllTime);

  await measureStep(
    runDir,
    WorkloadStep.BootToDashboard,
    PerfSurface.Dashboard,
    async () => {
      await gotoNav(page, WorkloadNav.Dashboard.id);
      await waitForNavView(page, WorkloadNav.Dashboard.label);
    },
    bootStartedAt
  );

  await measureStep(
    runDir,
    WorkloadStep.NavSessions,
    PerfSurface.Sessions,
    async () => {
      await gotoNav(page, WorkloadNav.Sessions.id);
      await waitForNavView(page, WorkloadNav.Sessions.label);
      await expect(firstSessionRowLink(page)).toBeVisible({
        timeout: STEP_WAIT_MS,
      });
    }
  );

  await runPaginationSteps(page, runDir);

  await measureStep(
    runDir,
    WorkloadStep.OpenSessionDetail,
    PerfSurface.Sessions,
    async () => {
      await openDetailFromList(
        page,
        page.locator(VISIBLE_SESSION_ROW_LINK),
        WorkloadNav.Sessions.label
      );
    }
  );

  await measureStep(
    runDir,
    WorkloadStep.NavBranches,
    PerfSurface.Branches,
    async () => {
      await gotoNav(page, WorkloadNav.Branches.id);
      await waitForNavView(page, WorkloadNav.Branches.label);
    }
  );

  await measureStep(
    runDir,
    WorkloadStep.NavAgents,
    PerfSurface.Agents,
    async () => {
      await gotoNav(page, WorkloadNav.Agents.id);
      await expect(page.getByLabel(AGENTS_SEARCH_LABEL)).toBeVisible({
        timeout: STEP_WAIT_MS,
      });
    }
  );

  await measureStep(
    runDir,
    WorkloadStep.NavInsights,
    PerfSurface.Dashboard,
    async () => {
      await gotoNav(page, WorkloadNav.Insights.id);
      await expect(
        page.getByRole("heading", {
          exact: true,
          level: 1,
          name: WorkloadNav.Insights.label,
        })
      ).toBeVisible({ timeout: STEP_WAIT_MS });
    }
  );

  await measureStep(
    runDir,
    WorkloadStep.ReturnDashboard,
    PerfSurface.Dashboard,
    async () => {
      await gotoNav(page, WorkloadNav.Dashboard.id);
      await waitForNavView(page, WorkloadNav.Dashboard.label);
    }
  );
}

async function runPaginationSteps(page: Page, runDir: string): Promise<void> {
  for (let index = 1; index <= PAGINATE_STEP_COUNT; index += 1) {
    const step = `paginate-${index}`;
    const startedAt = performance.now();
    const startedAtEpochMs = Date.now();
    try {
      await loadNextSessionsPage(page);
      recordStep(
        runDir,
        step,
        PerfSurface.Sessions,
        startedAt,
        startedAtEpochMs
      );
    } catch (error) {
      recordStep(
        runDir,
        `${step}${TIMEOUT_STEP_SUFFIX}`,
        PerfSurface.Sessions,
        startedAt,
        startedAtEpochMs
      );
      console.warn(`[perf] ${step} did not settle: ${describeError(error)}`);
      return;
    }
  }
}

async function loadNextSessionsPage(page: Page): Promise<void> {
  const loaded = await loadedSessionRows(page);
  const band = page.locator(VISIBLE_SCROLL_BAND).first();
  await expect(band).toBeVisible({ timeout: STEP_WAIT_MS });
  await band.evaluate((element) => {
    element.scrollTop = element.scrollHeight;
    element.dispatchEvent(new Event("scroll"));
  });
  await expect
    .poll(() => loadedSessionRows(page), { timeout: STEP_WAIT_MS })
    .toBeGreaterThan(loaded);
}

async function loadedSessionRows(page: Page): Promise<number> {
  const rowCount = await page
    .locator('[role="grid"]:visible')
    .first()
    .getAttribute("aria-rowcount");
  if (rowCount === null) {
    throw new Error("the Sessions grid published no aria-rowcount");
  }
  return Number(rowCount) - ARIA_HEADER_ROW_COUNT;
}

function firstSessionRowLink(page: Page): Locator {
  return page.locator(VISIBLE_SESSION_ROW_LINK).first();
}

async function waitForNavView(page: Page, label: string): Promise<void> {
  await expect(
    page.locator("header").getByText(label, { exact: true })
  ).toBeVisible({ timeout: STEP_WAIT_MS });
}

async function measureStep(
  runDir: string,
  step: string,
  surface: PerfSurface,
  run: () => Promise<void>,
  startedAt: number = performance.now()
): Promise<void> {
  const startedAtEpochMs = Date.now() - (performance.now() - startedAt);
  try {
    await run();
    recordStep(runDir, step, surface, startedAt, startedAtEpochMs);
  } catch (error) {
    recordStep(
      runDir,
      `${step}${TIMEOUT_STEP_SUFFIX}`,
      surface,
      startedAt,
      startedAtEpochMs
    );
    console.warn(`[perf] ${step} did not settle: ${describeError(error)}`);
  }
}

function recordStep(
  runDir: string,
  step: string,
  surface: PerfSurface,
  startedAt: number,
  startedAtEpochMs: number
): void {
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
  for (const workloadFile of [
    WORKLOAD_MARKS_FILE_NAME,
    WORKLOAD_PHASES_FILE_NAME,
  ]) {
    expect(
      fs.existsSync(path.join(runDir, workloadFile)),
      `${workloadFile} should have been written to ${runDir}`
    ).toBe(true);
  }

  for (const fileName of REQUIRED_CAPTURE_ARTIFACTS) {
    const filePath = path.join(runDir, fileName);
    expect(
      fs.existsSync(filePath),
      `${fileName} missing from ${runDir} — the profiling instrumentation did not run. ${captureRemedy(fileName)}`
    ).toBe(true);
    expect(
      fs.statSync(filePath).size,
      `${fileName} is empty — capture started but never flushed. ${captureRemedy(fileName)}`
    ).toBeGreaterThan(0);
  }
}

function captureRemedy(fileName: string): string {
  if (fileName === ProfilingArtifactFile.RenderCommits) {
    return (
      "React strips `<Profiler onRender>` from its production build, so the renderer must be built " +
      `with ${ProfilingEnvVar.RendererBuild}=${PROFILING_RENDERER_BUILD_ENABLED_VALUE} ` +
      "(`just profile-desktop` does this for you; a bare `pnpm -C apps/desktop build` does not)."
    );
  }
  return `Confirm ${ProfilingEnvVar.Dir} reached the app.`;
}
