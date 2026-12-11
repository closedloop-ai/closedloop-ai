/**
 * E2E smoke test (ISS-4527): every top-level nav view mounts and renders WITH a
 * seeded local corpus — the data-backed companion to all-views-smoke.spec.ts.
 *
 * The empty-DB smoke (all-views-smoke.spec.ts) proves each view renders cleanly
 * from an EMPTY store — i.e. its "correct empty state" path. It cannot catch a
 * regression that only fires once real rows are present: a data-driven view that
 * crashes, mis-projects, or silently stays in its empty state when the store is
 * populated passes the empty smoke but is broken for every real user. This spec
 * closes that gap: it seeds the store while the app is DOWN (no cross-process WAL
 * contention — the same DB-direct path the Branches/Sessions specs use), boots
 * the app once against the seeded store, and for each view asserts BOTH:
 *   - the view's data-backed content is visible (its seeded rows/cards/values,
 *     NOT the empty state), where the view projects from the seeded corpus, and
 *   - no crash-fallback / uncaught error / chunk-load console error fired while
 *     that view's lazy chunk evaluated (the same health gate the empty smoke uses).
 *
 * Views the seeded corpus drives to a data-backed state:
 *   - dashboard  — SESSIONS KPI = "3", NOT the "No agent sessions yet" empty state
 *   - sessions   — each seeded session name renders as a row link
 *   - branches   — the seeded merged branch row + its GitHub PR chip render
 *   - insights   — after "Load insights", the seeded rows populate the table
 *
 * Agents reaches its ready inventory and Diagnostics its body heading before
 * health is sampled. Their data-backed flows live in focused specs.
 *
 * Uses ONE app launch and soft assertions so a single broken view is reported
 * without masking the rest.
 *
 * Prerequisites:
 *   - The app must be built first: `pnpm -C apps/desktop build`
 *   - Run via: npx playwright test --config apps/desktop/playwright.config.ts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { encodeBranchId } from "@repo/api/src/types/branch.ts";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { isolatedHarnessHomes } from "../helpers/isolated-harness-homes";
import { agentsBodyReady } from "./helpers/all-views-body";
import {
  gotoHash,
  gotoNav,
  launchDesktopApp,
  widenToAllTime,
} from "./helpers/desktop-app";
import {
  type ClosedAtOnlyBranchSeed,
  type SessionListSeed,
  seedClosedAtOnlySinglePrBranch,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const BRANCH_SEED: ClosedAtOnlyBranchSeed = {
  repoFullName: "acme/web",
  branchName: "iss-4527-seeded-smoke-branch",
  sessionId: "iss-4527-seeded-smoke-branch-session",
  prNumber: 4527,
  closedAt: "2026-05-20T12:00:00.000Z",
};

const BRANCH_PR_URL = `https://github.com/${BRANCH_SEED.repoFullName}/pull/${BRANCH_SEED.prNumber}`;

const SESSION_SEEDS: SessionListSeed[] = [
  { sessionId: "iss-4527-sessions-alpha", name: "iss-4527 sessions alpha" },
  { sessionId: "iss-4527-sessions-bravo", name: "iss-4527 sessions bravo" },
];

const SEEDED_SESSION_TOTAL = 1 + SESSION_SEEDS.length;

const INSIGHTS_POPULATED_COUNT_FOOTER = `1-${SEEDED_SESSION_TOTAL} of ${SEEDED_SESSION_TOTAL}`;

const BRANCHES_UNAVAILABLE_TEXT = "Couldn't load branches";
const BRANCHES_NO_MATCHES_TITLE = "No matching branches";
const BRANCHES_NO_BRANCHES_TITLE = "No branches yet";

const BRANCHES_READ_SETTLE_TIMEOUT_MS = 60_000;
const BRANCHES_SEEDED_CONTENT_TIMEOUT_MS = 15_000;

const CRASH_FALLBACK_TEXT = "Something went wrong";
const FATAL_CONSOLE_PATTERNS = [
  "failed to fetch dynamically imported module",
  "error loading dynamically imported module",
  "importing a module script failed",
  "loading chunk",
  "error boundary caught",
];

function fatalConsoleErrors(consoleErrors: string[]): string[] {
  return consoleErrors.filter((text) => {
    const lowered = text.toLowerCase();
    return FATAL_CONSOLE_PATTERNS.some((pattern) => lowered.includes(pattern));
  });
}

async function expectSurfaceHealthy(
  page: Page,
  label: string,
  captured: {
    pageErrors: Error[];
    errorsBefore: number;
    consoleErrors: string[];
    consoleBefore: number;
  }
): Promise<void> {
  await expect
    .soft(
      page.getByText(CRASH_FALLBACK_TEXT, { exact: true }),
      `${label}: RootErrorBoundary crash fallback must not be shown`
    )
    .toHaveCount(0);

  expect
    .soft(
      captured.pageErrors.slice(captured.errorsBefore),
      `${label}: navigation should not throw uncaught renderer errors`
    )
    .toEqual([]);

  expect
    .soft(
      fatalConsoleErrors(captured.consoleErrors.slice(captured.consoleBefore)),
      `${label}: no chunk-load / error-boundary console errors`
    )
    .toEqual([]);
}

type SeededViewCase = {
  navId: string;
  label: string;
  assertData: (page: Page) => Promise<void>;
};

function dashboardKpiValue(page: Page, label: string): Locator {
  return page
    .locator('[data-tour="stats"] [data-slot="card"]')
    .filter({ hasText: label })
    .locator('[data-slot="card-title"] span')
    .first();
}

const SEEDED_VIEWS: SeededViewCase[] = [
  {
    navId: "dashboard",
    label: "Dashboard",
    assertData: async (page) => {
      await expect(page.getByText("No agent sessions yet")).toHaveCount(0);
      await expect(dashboardKpiValue(page, "Sessions")).toHaveText(
        String(SEEDED_SESSION_TOTAL),
        { timeout: 45_000 }
      );
    },
  },
  {
    navId: "sessions",
    label: "Sessions",
    assertData: async (page) => {
      for (const session of SESSION_SEEDS) {
        await expect(
          page.getByRole("link", { name: session.name })
        ).toBeVisible({ timeout: 30_000 });
      }
    },
  },
  {
    navId: "branches",
    label: "Branches",
    assertData: async (page) => {
      const branchesRegion = page.locator(
        '[role="region"][aria-label="Branches"]'
      );
      const branchesReadSettled = branchesRegion
        .getByRole("grid")
        .or(
          branchesRegion.getByText(BRANCHES_UNAVAILABLE_TEXT, { exact: true })
        )
        .or(
          branchesRegion.getByText(BRANCHES_NO_MATCHES_TITLE, { exact: true })
        )
        .or(
          branchesRegion.getByText(BRANCHES_NO_BRANCHES_TITLE, { exact: true })
        );
      await expect(
        branchesReadSettled.first(),
        "branches: the list read should settle into one of its terminal states"
      ).toBeVisible({ timeout: BRANCHES_READ_SETTLE_TIMEOUT_MS });
      await expect(
        branchesRegion.getByText(BRANCHES_UNAVAILABLE_TEXT, { exact: true }),
        "branches: the list read should not have failed"
      ).toHaveCount(0);

      const branchLink = page
        .locator('a[href^="#/branches/"]')
        .filter({ hasText: BRANCH_SEED.branchName });
      await expect(branchLink.first()).toBeVisible({
        timeout: BRANCHES_SEEDED_CONTENT_TIMEOUT_MS,
      });
      await expect(
        page.locator(`a[href="${BRANCH_PR_URL}"]`).first()
      ).toBeVisible({ timeout: BRANCHES_SEEDED_CONTENT_TIMEOUT_MS });
    },
  },
  {
    navId: "insights",
    label: "Insights",
    assertData: async (page) => {
      const loadButton = page.getByRole("button", { name: "Load insights" });
      await expect(loadButton).toBeVisible({ timeout: 15_000 });
      await loadButton.click();
      await expect(
        page.getByText(INSIGHTS_POPULATED_COUNT_FOOTER, { exact: true })
      ).toBeVisible({ timeout: 30_000 });
      await expect(page.getByText("No synced sessions found.")).toHaveCount(0);
    },
  },
];

const HEALTH_ONLY_VIEWS: {
  navId: string;
  label: string;
  heading?: string;
  readyBody?: (page: Page) => Locator;
}[] = [
  { navId: "agents", label: "Agents", readyBody: agentsBodyReady },
  { navId: "diagnostics", label: "Diagnostics", heading: "Diagnostics" },
];

type DetailCase = {
  name: string;
  hash: string;
  parentLabel: string;
  assertData: (page: Page) => Promise<void>;
};

const DETAIL_SURFACES: DetailCase[] = [
  {
    name: "session-detail",
    hash: `/sessions/${BRANCH_SEED.sessionId}`,
    parentLabel: "Sessions",
    assertData: async (page) => {
      await expect(
        page.getByRole("heading", {
          name: BRANCH_SEED.sessionId,
          level: 1,
          exact: true,
        })
      ).toBeVisible({ timeout: 30_000 });
    },
  },
  {
    name: "branch-detail",
    hash: `/branches/${encodeURIComponent(encodeBranchId({ repoFullName: BRANCH_SEED.repoFullName, branchName: BRANCH_SEED.branchName }))}`,
    parentLabel: "Branches",
    assertData: async (page) => {
      await expect(
        page.getByRole("heading", {
          name: BRANCH_SEED.branchName,
          level: 1,
        })
      ).toBeAttached({ timeout: 30_000 });
      await expect(page.getByText("Branch not found")).toHaveCount(0);
    },
  },
  {
    name: "agent-detail",
    hash: "/agents/iss-4527-smoke-missing-slug",
    parentLabel: "Agents",
    assertData: async (page) => {
      await expect(
        page.getByText("Component not found", { exact: true })
      ).toBeVisible({ timeout: 15_000 });
    },
  },
];

async function assertTopbarLabel(
  page: Page,
  navId: string,
  label: string
): Promise<void> {
  await expect
    .soft(
      page.locator("header").getByText(label, { exact: true }),
      `${navId}: Topbar label "${label}" should be visible`
    )
    .toBeVisible({ timeout: 15_000 });
}

async function assertViewHeading(
  page: Page,
  navId: string,
  heading: string
): Promise<void> {
  await expect
    .soft(
      page.getByRole("heading", { name: heading, level: 1, exact: true }),
      `${navId}: body heading "${heading}" should be visible`
    )
    .toBeVisible({ timeout: 15_000 });
}

async function runViewDataAssertionSoftly(
  view: SeededViewCase,
  page: Page
): Promise<void> {
  try {
    await view.assertData(page);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    expect
      .soft(
        message,
        `${view.navId}: seeded data-backed content assertion failed`
      )
      .toBe("");
  }
}

async function runDetailDataAssertionSoftly(
  detail: DetailCase,
  page: Page
): Promise<void> {
  try {
    await detail.assertData(page);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    expect
      .soft(
        message,
        `${detail.name}: seeded data-backed content assertion failed`
      )
      .toBe("");
  }
}

test.describe("All views smoke (seeded corpus, ISS-4527)", () => {
  test("every view mounts and renders its seeded, data-backed content without JS errors", async () => {
    test.setTimeout(300_000);

    const harnessHomes = createIsolatedHarnessHomes();
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-smoke-seeded-udd-")
    );
    const seedEnv = { ...harnessHomes.env };

    try {
      const first = await launchDesktopApp({
        env: seedEnv,
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
        await first.page.evaluate(
          ([onboardedKey, tourSeenKey]) => {
            localStorage.setItem(onboardedKey, "1");
            localStorage.setItem(tourSeenKey, "1");
          },
          [dashboardOnboardedStorageKey, dashboardTourSeenStorageKey]
        );
      } finally {
        await first.cleanup();
      }

      await seedClosedAtOnlySinglePrBranch(userDataDir, BRANCH_SEED);
      await seedSessionsList(userDataDir, SESSION_SEEDS);

      const { page, pageErrors, consoleErrors, cleanup } =
        await launchDesktopApp({
          env: seedEnv,
          keepUserDataDir: true,
          userDataDir,
        });

      try {
        for (const view of SEEDED_VIEWS) {
          const errorsBefore = pageErrors.length;
          const consoleBefore = consoleErrors.length;

          await gotoNav(page, view.navId);
          await assertTopbarLabel(page, view.navId, view.label);

          if (view.navId === "dashboard") {
            await widenToAllTime(page);
          }
          if (view.navId === "sessions" || view.navId === "branches") {
            await widenToAllTime(page);
          }

          await runViewDataAssertionSoftly(view, page);
          await expectSurfaceHealthy(page, view.navId, {
            pageErrors,
            errorsBefore,
            consoleErrors,
            consoleBefore,
          });
        }

        for (const view of HEALTH_ONLY_VIEWS) {
          const errorsBefore = pageErrors.length;
          const consoleBefore = consoleErrors.length;

          await gotoNav(page, view.navId);
          await assertTopbarLabel(page, view.navId, view.label);
          if (view.heading) {
            await assertViewHeading(page, view.navId, view.heading);
          }
          if (view.readyBody) {
            await expect
              .soft(
                view.readyBody(page),
                `${view.navId}: inventory body should finish loading`
              )
              .toBeVisible({ timeout: 15_000 });
          }
          await expectSurfaceHealthy(page, view.navId, {
            pageErrors,
            errorsBefore,
            consoleErrors,
            consoleBefore,
          });
        }

        for (const detail of DETAIL_SURFACES) {
          const errorsBefore = pageErrors.length;
          const consoleBefore = consoleErrors.length;

          await gotoHash(page, detail.hash);

          await expect
            .soft(
              page
                .locator("header")
                .getByText(detail.parentLabel, { exact: true }),
              `${detail.name}: breadcrumb "${detail.parentLabel}" should be visible`
            )
            .toBeVisible({ timeout: 15_000 });

          await runDetailDataAssertionSoftly(detail, page);

          await expectSurfaceHealthy(page, detail.name, {
            pageErrors,
            errorsBefore,
            consoleErrors,
            consoleBefore,
          });
        }
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      harnessHomes.cleanup();
    }
  });
});

function createIsolatedHarnessHomes(): {
  env: Record<string, string>;
  cleanup: () => void;
} {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-smoke-seeded-homes-")
  );
  return {
    env: isolatedHarnessHomes(root),
    cleanup: () => {
      fs.rmSync(root, { recursive: true, force: true });
    },
  };
}
