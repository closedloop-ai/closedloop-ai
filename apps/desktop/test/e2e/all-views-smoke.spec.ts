import { expect, type Locator, type Page, test } from "@playwright/test";
import { agentsBodyReady } from "./helpers/all-views-body";
import { DASHBOARD_HEADING } from "./helpers/dashboard-header-copy";
import {
  activeNavPanel,
  gotoHash,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";

type ViewCase = {
  navId: string;
  label: string;
  heading?: { name: string; level: 1 | 2 };
  emptyText?: string;
  readyBody?: (page: Page) => Locator;
};

type DetailCase = {
  name: string;
  hash: string;
  parentLabel: string;
  missingText: string;
};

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

const VIEWS: ViewCase[] = [
  {
    navId: "dashboard",
    label: "Dashboard",
    heading: { name: DASHBOARD_HEADING, level: 1 },
  },
  { navId: "sessions", label: "Sessions", emptyText: "No sessions yet" },
  { navId: "branches", label: "Branches", emptyText: "No matching branches" },
  {
    navId: "insights",
    label: "Insights",
    heading: { name: "Insights", level: 1 },
  },
  { navId: "agents", label: "Agents", readyBody: agentsBodyReady },
  {
    navId: "diagnostics",
    label: "Diagnostics",
    heading: { name: "Diagnostics", level: 1 },
  },
];

const DETAIL_SURFACES: DetailCase[] = [
  {
    name: "session-detail",
    hash: "/sessions/e2e-smoke-missing-id",
    parentLabel: "Sessions",
    missingText: "Session not found",
  },
  {
    name: "branch-detail",
    hash: "/branches/e2e-smoke-missing-id",
    parentLabel: "Branches",
    missingText: "Branch not found",
  },
  {
    name: "agent-detail",
    hash: "/agents/e2e-smoke-missing-slug",
    parentLabel: "Agents",
    missingText: "Component not found",
  },
];

test.describe("All views smoke", () => {
  test("every nav + detail view mounts, renders its shell, and throws no JS errors", async () => {
    test.setTimeout(240_000);

    const { page, pageErrors, consoleErrors, cleanup } = await launchDesktopApp(
      {
        userDataPrefix: "desktop-smoke-e2e-",
      }
    );

    try {
      for (const view of VIEWS) {
        const errorsBefore = pageErrors.length;
        const consoleBefore = consoleErrors.length;

        await gotoNav(page, view.navId);

        await expect
          .soft(
            page.locator("header").getByText(view.label, { exact: true }),
            `${view.navId}: Topbar label "${view.label}" should be visible`
          )
          .toBeVisible({ timeout: 15_000 });

        if (view.heading) {
          await expect
            .soft(
              page.getByRole("heading", {
                name: view.heading.name,
                level: view.heading.level,
                exact: true,
              }),
              `${view.navId}: heading "${view.heading.name}" should be visible`
            )
            .toBeVisible({ timeout: 15_000 });
        }
        if (view.emptyText) {
          await expect
            .soft(
              activeNavPanel(page, view.navId).getByText(view.emptyText, {
                exact: true,
              }),
              `${view.navId}: body should reach its healthy empty state`
            )
            .toBeVisible({ timeout: 15_000 });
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

        await expect
          .soft(
            page.getByText(detail.missingText, { exact: true }),
            `${detail.name}: body should reach its missing-record state`
          )
          .toBeVisible({ timeout: 15_000 });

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
  });
});
