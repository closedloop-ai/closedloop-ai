import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { HELP_COMPLETE_SURFACE_FLAG_KEY } from "../../../../packages/api/src/types/help-complete-surface-flag";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../src/shared/desktop-docs-help-flag";
import {
  gotoHash,
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  armDocsHelpFailure,
  DocsHelpFailureOperation,
  readDocsHelpFailureGateStats,
} from "./helpers/docs-help-failure-gate";

const SURFACE_TEST_ID = "help-surface-v2";

const DEEP_LINK_PAGE_PATH = "getting-started/prerequisites";
const DEEP_LINK_PAGE_TITLE = "Prerequisites";
const DEEP_LINK_HEADING_SLUG = "optional-tools";
const DEEP_LINK_NAV_GROUP = "Getting Started";
const DEEP_LINK_HASH = `/help?page=${encodeURIComponent(
  DEEP_LINK_PAGE_PATH
)}&heading=${DEEP_LINK_HEADING_SLUG}`;

const PAGE_ERROR_TEST_ID = "help-surface-v2-page-error";
const PAGE_ERROR_TITLE = "Couldn't load this page";
const PAGE_MISSING_TITLE = "Page not found";

const SECOND_PAGE_TITLE = "Install the Desktop app";
const ABSENT_PAGE_HASH = "/help?page=getting-started%2Fnot-in-this-snapshot";

const PANE_SEARCH_LABEL = "Search documentation";
const PANE_RESULTS_LABEL = "Search results";
const PANE_SEARCH_QUERY = "Documentation";

const PANE_SEARCH_FAILED_TEST_ID = "help-surface-v2-search-failed";

const MOUNT_TIMEOUT_MS = 30_000;
const WIDE_VIEWPORT = { height: 900, width: 1380 };

test.describe("Help surface v2 (ISS-10005)", () => {
  test("opens a docs deep link inside the shared surface, at its anchor", async () => {
    test.setTimeout(300_000);

    await withHelpProfile(
      { flagOn: true, prefix: "iss-10005-deep-link" },
      async (page, pageErrors) => {
        await openHelpDeepLink(page);

        const surface = page.getByTestId(SURFACE_TEST_ID);
        await expect(surface).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(
          surface.getByRole("heading", { level: 1, name: DEEP_LINK_PAGE_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          surface.getByRole("navigation", { name: "Documentation" })
        ).toContainText(DEEP_LINK_NAV_GROUP);

        const anchor = surface.locator(`#${DEEP_LINK_HEADING_SLUG}`);
        await expect(anchor).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(anchor).toBeInViewport();

        expect(pageErrors).toEqual([]);
      }
    );
  });

  test("keeps the shipped Help body, with no surface root, when the key is off", async () => {
    test.setTimeout(300_000);

    await withHelpProfile(
      { flagOn: false, prefix: "iss-10005-flag-off" },
      async (page, pageErrors) => {
        await openHelpDeepLink(page);

        await expect(
          page.getByRole("heading", { level: 1, name: DEEP_LINK_PAGE_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(page.getByTestId(SURFACE_TEST_ID)).toHaveCount(0);

        expect(pageErrors).toEqual([]);
      }
    );
  });

  test("drives the reader to the unavailable notice, not the missing one, when getPage rejects", async () => {
    test.setTimeout(300_000);

    await withHelpProfile(
      {
        docsHelpFailureGate: true,
        flagOn: true,
        prefix: "iss-10366-getpage-rejected",
      },
      async (page, pageErrors, app) => {
        await openHelpDeepLink(page);

        const surface = page.getByTestId(SURFACE_TEST_ID);
        await expect(surface).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          surface.getByRole("heading", { level: 1, name: DEEP_LINK_PAGE_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(surface.getByTestId(PAGE_ERROR_TEST_ID)).toHaveCount(0);

        await gotoHash(page, ABSENT_PAGE_HASH);
        await expect(
          surface.getByRole("heading", { level: 2, name: PAGE_MISSING_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(surface.getByTestId(PAGE_ERROR_TEST_ID)).toHaveCount(0);

        const armed = await armDocsHelpFailure(
          app,
          DocsHelpFailureOperation.GetPage
        );
        expect(armed.succeeded).toBeGreaterThan(0);
        expect(armed.failed).toBe(0);

        const secondPage = surface
          .getByRole("navigation", { name: "Documentation" })
          .getByRole("button", { name: SECOND_PAGE_TITLE });
        await expect(secondPage).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await secondPage.click();

        const pageError = surface.getByTestId(PAGE_ERROR_TEST_ID);
        await expect(pageError).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          pageError.getByRole("heading", { level: 2, name: PAGE_ERROR_TITLE })
        ).toBeVisible();
        await expect(
          surface.getByRole("heading", { level: 2, name: PAGE_MISSING_TITLE })
        ).toHaveCount(0);

        const settled = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.GetPage
        );
        expect(settled.failed).toBeGreaterThan(0);

        const beforeSearch = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.Search
        );
        await surface
          .getByRole("searchbox", { name: PANE_SEARCH_LABEL })
          .fill(PANE_SEARCH_QUERY);
        await expect(
          surface
            .getByRole("list", { name: PANE_RESULTS_LABEL })
            .getByRole("button")
            .first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect
          .poll(
            async () =>
              (
                await readDocsHelpFailureGateStats(
                  app,
                  DocsHelpFailureOperation.Search
                )
              ).succeeded,
            { timeout: MOUNT_TIMEOUT_MS }
          )
          .toBeGreaterThan(beforeSearch.succeeded);
        const searched = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.Search
        );
        expect(searched.failed).toBe(0);

        expect(pageErrors).toEqual([]);
      }
    );
  });

  test("keeps the reader answering while an armed search rejects", async () => {
    test.setTimeout(300_000);

    await withHelpProfile(
      {
        docsHelpFailureGate: true,
        flagOn: true,
        prefix: "iss-10366-search-rejected",
      },
      async (page, pageErrors, app) => {
        await openHelpDeepLink(page);

        const surface = page.getByTestId(SURFACE_TEST_ID);
        await expect(surface).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        const searchbox = surface.getByRole("searchbox", {
          name: PANE_SEARCH_LABEL,
        });

        await searchbox.fill(PANE_SEARCH_QUERY);
        await expect(
          surface
            .getByRole("list", { name: PANE_RESULTS_LABEL })
            .getByRole("button")
            .first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          surface.getByTestId(PANE_SEARCH_FAILED_TEST_ID)
        ).toHaveCount(0);

        const armed = await armDocsHelpFailure(
          app,
          DocsHelpFailureOperation.Search
        );
        expect(armed.succeeded).toBeGreaterThan(0);
        expect(armed.failed).toBe(0);

        await searchbox.fill("");
        await searchbox.fill(PANE_SEARCH_QUERY);
        await expect(
          surface.getByTestId(PANE_SEARCH_FAILED_TEST_ID)
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        const searchFailed = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.Search
        );
        expect(searchFailed.failed).toBeGreaterThan(0);

        const beforeGetPage = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.GetPage
        );
        await gotoHash(page, ABSENT_PAGE_HASH);
        await expect(
          surface.getByRole("heading", { level: 2, name: PAGE_MISSING_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await openHelpDeepLink(page);
        await expect(
          surface.getByRole("heading", { level: 1, name: DEEP_LINK_PAGE_TITLE })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(surface.getByTestId(PAGE_ERROR_TEST_ID)).toHaveCount(0);

        await expect
          .poll(
            async () =>
              (
                await readDocsHelpFailureGateStats(
                  app,
                  DocsHelpFailureOperation.GetPage
                )
              ).succeeded,
            { timeout: MOUNT_TIMEOUT_MS }
          )
          .toBeGreaterThan(beforeGetPage.succeeded);
        const getPageStats = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.GetPage
        );
        expect(getPageStats.failed).toBe(0);

        expect(pageErrors).toEqual([]);
      }
    );
  });
});

async function openHelpDeepLink(page: Page): Promise<void> {
  await page.setViewportSize(WIDE_VIEWPORT);
  await gotoHash(page, DEEP_LINK_HASH);
}

async function withHelpProfile(
  {
    docsHelpFailureGate = false,
    flagOn,
    prefix,
  }: {
    docsHelpFailureGate?: boolean;
    flagOn: boolean;
    prefix: string;
  },
  run: (
    page: Page,
    pageErrors: Error[],
    app: ElectronApplication
  ) => Promise<void>
): Promise<void> {
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  try {
    const { app, cleanup, page, pageErrors } = await launchDesktopApp({
      beforeLaunch: (dir: string) => {
        seedDesktopFeatureFlags(dir, {
          [DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY]: true,
          ...(flagOn ? { [HELP_COMPLETE_SURFACE_FLAG_KEY]: true } : {}),
        });
      },
      docsHelpFailureGate,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(page, pageErrors, app);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}
