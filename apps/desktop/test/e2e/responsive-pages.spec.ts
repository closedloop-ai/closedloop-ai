import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { clickRowLinkInScrollBand } from "../../../../e2e/helpers/list-surface-row-link";
import {
  dashboardOnboardedStorageKey,
  dashboardTourSeenStorageKey,
} from "../../src/renderer/components/dashboard/dashboard-storage-keys";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import { expectFixtureInsideDefaultDateWindow } from "./helpers/date-window-fixture-guard";
import {
  activeNavPanel,
  breadcrumbParentLink,
  gotoNav,
  launchDesktopApp,
  widenToAllTime,
} from "./helpers/desktop-app";
import {
  type SessionListSeed,
  seedClosedAtOnlySinglePrBranch,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const DAY_MS = 24 * 60 * 60 * 1000;

const SESSIONS_SCROLL_BAND_TEST_ID = "grid-table-scroll-band";
const SESSIONS_NAV_ID = "sessions";
const BRANCHES_NAV_ID = "branches";
const BRANCHES_SCROLL_BAND_TEST_ID = "branches-scroll-container";

const RESPONSIVE_BRANCH_CLOSED_AT = new Date(Date.now() - DAY_MS).toISOString();
const RESPONSIVE_BRANCH_SEED = {
  repoFullName: "closedloop-ai/responsive-desktop-check",
  branchName: "feature/fea-2511-small-resolution-responsive-branch",
  sessionId: "fea-2511-dashboard-branch-session",
  prNumber: 2511,
  closedAt: RESPONSIVE_BRANCH_CLOSED_AT,
} as const;
const RESPONSIVE_SESSIONS: SessionListSeed[] = Array.from(
  { length: 30 },
  (_value, index) => ({
    sessionId: `fea-2511-session-${String(index + 1).padStart(2, "0")}`,
    name: `FEA-2511 narrow sessions ${String(index + 1).padStart(2, "0")}`,
  })
);

test.describe("Responsive desktop pages", () => {
  test("enforces the 640px window minimum and keeps dashboard, sessions, and branches usable", async () => {
    test.setTimeout(180_000);
    expectSeedInsideDefaultWindow();

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-responsive-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-responsive-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-responsive-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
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

      await seedClosedAtOnlySinglePrBranch(userDataDir, RESPONSIVE_BRANCH_SEED);
      await seedSessionsList(userDataDir, RESPONSIVE_SESSIONS);

      const { app, page, pageErrors, cleanup } = await launchDesktopApp({
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        const minimumWidth = await app.evaluate(({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          if (!window) {
            throw new Error("No Desktop window was open");
          }
          return window.getMinimumSize()[0];
        });
        expect(minimumWidth).toBe(MIN_WINDOW_WIDTH);
        await app.evaluate(({ BrowserWindow }, width) => {
          const [window] = BrowserWindow.getAllWindows();
          if (!window) {
            throw new Error("No Desktop window was open");
          }
          window.setBounds({ height: 760, width: width - 1 });
        }, MIN_WINDOW_WIDTH);
        await expect
          .poll(() =>
            app.evaluate(({ BrowserWindow }) => {
              const [window] = BrowserWindow.getAllWindows();
              return window?.getBounds().width;
            })
          )
          .toBe(MIN_WINDOW_WIDTH);
        const contentWidth = await app.evaluate(({ BrowserWindow }) => {
          const [window] = BrowserWindow.getAllWindows();
          if (!window) {
            throw new Error("No Desktop window was open");
          }
          return window.getContentSize()[0];
        });
        expect(contentWidth).toBe(MIN_WINDOW_WIDTH);
        await expect
          .poll(() => page.evaluate(() => globalThis.innerWidth))
          .toBe(contentWidth);

        await gotoNav(page, "dashboard");
        await expect(
          page.getByRole("heading", {
            exact: true,
            level: 1,
            name: DASHBOARD_HEADING,
          })
        ).toBeVisible({ timeout: 30_000 });
        await widenToAllTime(page);
        await expectNoHorizontalOverflow(page, "dashboard");

        await gotoNav(page, SESSIONS_NAV_ID);
        await expectNavViewMounted(page, "Sessions");
        await widenToAllTime(page);
        await expect(
          activeNavPanel(page, SESSIONS_NAV_ID).getByText(
            "FEA-2511 narrow sessions 30"
          )
        ).toBeVisible({ timeout: 30_000 });
        await expectNoHorizontalOverflow(page, "sessions");

        const sessionLink = activeNavPanel(page, SESSIONS_NAV_ID).getByRole(
          "link",
          { exact: true, name: "FEA-2511 narrow sessions 30" }
        );
        await clickRowLinkInScrollBand(
          sessionLink,
          SESSIONS_SCROLL_BAND_TEST_ID
        );
        await expect(
          page
            .locator("header")
            .getByRole("link", { name: "Sessions", exact: true })
        ).toBeVisible();
        await expectNoHorizontalOverflow(page, "session detail");

        await gotoNav(page, BRANCHES_NAV_ID);
        await expectNavViewMounted(page, "Branches");
        await widenToAllTime(page);
        await expect(
          activeNavPanel(page, BRANCHES_NAV_ID)
            .getByText(RESPONSIVE_BRANCH_SEED.branchName)
            .first()
        ).toBeVisible({ timeout: 30_000 });
        await expectNoHorizontalOverflow(page, "branches");

        const branchLink = activeNavPanel(page, BRANCHES_NAV_ID)
          .locator('a[href^="#/branches/"]')
          .filter({ hasText: RESPONSIVE_BRANCH_SEED.branchName });
        await clickRowLinkInScrollBand(
          branchLink,
          BRANCHES_SCROLL_BAND_TEST_ID
        );
        await expect(breadcrumbParentLink(page, "Branches")).toBeVisible({
          timeout: 30_000,
        });
        await expectNoHorizontalOverflow(page, "branch detail");

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { recursive: true, force: true });
      fs.rmSync(claudeHome, { recursive: true, force: true });
      fs.rmSync(codexHome, { recursive: true, force: true });
    }
  });
});

async function expectNavViewMounted(page: Page, title: string): Promise<void> {
  await expect(
    page.locator("header").getByText(title, { exact: true })
  ).toBeVisible({ timeout: 30_000 });
}

function expectSeedInsideDefaultWindow(): void {
  expectFixtureInsideDefaultDateWindow(
    RESPONSIVE_BRANCH_CLOSED_AT,
    "Seeded branch PR closedAt"
  );
}

async function expectNoHorizontalOverflow(
  page: Page,
  pageName: string
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const maxScrollWidth = Math.max(
            document.documentElement.scrollWidth,
            document.body.scrollWidth
          );
          return maxScrollWidth - document.documentElement.clientWidth;
        }),
      { message: `${pageName} should not overflow horizontally` }
    )
    .toBeLessThanOrEqual(1);
}
