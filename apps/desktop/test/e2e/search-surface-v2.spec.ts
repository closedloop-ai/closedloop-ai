import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from "@playwright/test";
import { PORTABLE_SEARCH_SURFACE_FLAG_KEY } from "@repo/api/src/types/portable-search-surface-flag.ts";
import { DOCS_HELP_SEARCH_FAILED_TITLE } from "@repo/app/help/lib/docs-help-labels.ts";
import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../src/shared/desktop-docs-help-flag";
import {
  launchDesktopApp,
  seedDesktopFeatureFlags,
} from "./helpers/desktop-app";
import {
  armDocsHelpFailure,
  DocsHelpFailureOperation,
  disarmDocsHelpFailure,
  readDocsHelpFailureGateStats,
} from "./helpers/docs-help-failure-gate";

const SURFACE_TEST_ID = "search-surface-v2";

const DESKTOP_LABS_NAV_FEATURE_FLAG_KEY = "labsNav";

const PALETTE_PLACEHOLDER = "Search documentation…";
const MOUNT_TIMEOUT_MS = 30_000;

const SEEDED_QUERY = "Documentation";
const SEEDED_HIT_HREF = "#/help?page=index";
const SEEDED_HIT_ITEM_VALUE = "index#";

const LEGACY_SEARCH_FAILED_TITLE = DOCS_HELP_SEARCH_FAILED_TITLE;
const SHARED_SEARCH_FAILED_TITLE = "Couldn't load results";
const RETRY_LABEL = "Try again";

const SHARED_NO_RESULTS_TITLE = "No results";
const LEGACY_NO_RESULTS_PREFIX = "No documentation matches";
const ABSENT_QUERY = "zzqqxvnosuchdocsterm";

test.describe("Search surface v2 in the desktop command palette", () => {
  test("mounts the shared surface behind ⌘K when the key is on", async () => {
    await withPalette({ portableSurface: true }, async (page) => {
      await openPalette(page);

      await expect(page.getByTestId(SURFACE_TEST_ID)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(page.locator('[data-slot="command-empty"]')).toHaveCount(0);

      await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill("api");
      await expect(page.getByTestId(SURFACE_TEST_ID)).toBeVisible();
      await expect(page.locator('[data-slot="command-empty"]')).toHaveCount(0);
    });
  });

  test("returns a docs hit whose row carries its Help destination", async () => {
    await withPalette({ portableSurface: true }, async (page) => {
      await openPalette(page);
      await page.getByPlaceholder(PALETTE_PLACEHOLDER).fill(SEEDED_QUERY);

      const row = page.getByTestId(SURFACE_TEST_ID).getByRole("link").first();
      await expect(row).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(row).toHaveAttribute("href", SEEDED_HIT_HREF);
    });
  });

  test("a ⌘K keydown with no usable key neither opens the palette nor throws (ISS-7493)", async () => {
    await withPalette({ portableSurface: false }, async (page) => {
      await openPalette(page);
      await page.keyboard.press("Escape");
      await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toBeHidden({
        timeout: MOUNT_TIMEOUT_MS,
      });

      const errors = await page.evaluate(() => {
        const seen: string[] = [];
        const onError = (event: ErrorEvent) => {
          seen.push(event.message);
        };
        window.addEventListener("error", onError);
        const keys: unknown[] = [undefined, null, 42];
        try {
          for (const key of keys) {
            const event = new KeyboardEvent("keydown", {
              bubbles: true,
              ctrlKey: true,
              metaKey: true,
            });
            Object.defineProperty(event, "key", {
              configurable: true,
              value: key,
            });
            window.dispatchEvent(event);
          }
        } finally {
          window.removeEventListener("error", onError);
        }
        return seen;
      });

      expect(errors).toEqual([]);
      await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toBeHidden();

      await openPalette(page);
    });
  });

  test("keeps the palette's own Docs group when the key is off", async () => {
    await withPalette({ portableSurface: false }, async (page) => {
      await openPalette(page);

      await expect(page.locator('[data-slot="command-empty"]')).toHaveCount(1);
      await expect(page.getByTestId(SURFACE_TEST_ID)).toHaveCount(0);
    });
  });

  test("shows the shared surface's failure body, not no-results, when the search rejects", async () => {
    test.setTimeout(300_000);

    await withPalette(
      { docsHelpFailureGate: true, portableSurface: true },
      async (page, app) => {
        await openPalette(page);
        const surface = page.getByTestId(SURFACE_TEST_ID);
        const input = page.getByPlaceholder(PALETTE_PLACEHOLDER);
        const failure = surface.getByText(SHARED_SEARCH_FAILED_TITLE);
        const noResults = surface.getByText(SHARED_NO_RESULTS_TITLE, {
          exact: true,
        });

        await input.fill(ABSENT_QUERY);
        await expect(noResults).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(failure).toHaveCount(0);

        const armed = await armDocsHelpFailure(
          app,
          DocsHelpFailureOperation.Search
        );
        expect(armed.succeeded).toBeGreaterThan(0);
        expect(armed.failed).toBe(0);

        await input.fill(SEEDED_QUERY);
        await expect(failure).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(noResults).toHaveCount(0);

        const retry = surface.getByRole("option", { name: RETRY_LABEL });
        await expect(retry).toBeVisible();

        const beforeRetry = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.Search
        );
        await retry.click();
        await expect
          .poll(
            async () =>
              (
                await readDocsHelpFailureGateStats(
                  app,
                  DocsHelpFailureOperation.Search
                )
              ).failed,
            { timeout: MOUNT_TIMEOUT_MS }
          )
          .toBeGreaterThan(beforeRetry.failed);

        await disarmDocsHelpFailure(app, DocsHelpFailureOperation.Search);
        await surface.getByRole("option", { name: RETRY_LABEL }).click();
        const row = surface.getByRole("link").first();
        await expect(row).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(row).toHaveAttribute("href", SEEDED_HIT_HREF);
        await expect(failure).toHaveCount(0);
      }
    );
  });

  test("shows the legacy group's failure row, not no-results, when the search rejects", async () => {
    test.setTimeout(300_000);

    await withPalette(
      { docsHelpFailureGate: true, portableSurface: false },
      async (page, app) => {
        await openPalette(page);
        const list = page.locator('[data-slot="command-list"]');
        const input = page.getByPlaceholder(PALETTE_PLACEHOLDER);
        const failure = list.getByText(LEGACY_SEARCH_FAILED_TITLE);
        const noResults = list.getByText(LEGACY_NO_RESULTS_PREFIX);

        await input.fill(ABSENT_QUERY);
        await expect(noResults).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(failure).toHaveCount(0);

        const armed = await armDocsHelpFailure(
          app,
          DocsHelpFailureOperation.Search
        );
        expect(armed.succeeded).toBeGreaterThan(0);
        expect(armed.failed).toBe(0);

        await input.fill(SEEDED_QUERY);
        await expect(failure).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(noResults).toHaveCount(0);

        const retry = list.getByRole("option", { name: RETRY_LABEL });
        await expect(retry).toBeVisible();

        const beforeRetry = await readDocsHelpFailureGateStats(
          app,
          DocsHelpFailureOperation.Search
        );
        await retry.click();
        await expect
          .poll(
            async () =>
              (
                await readDocsHelpFailureGateStats(
                  app,
                  DocsHelpFailureOperation.Search
                )
              ).failed,
            { timeout: MOUNT_TIMEOUT_MS }
          )
          .toBeGreaterThan(beforeRetry.failed);

        await disarmDocsHelpFailure(app, DocsHelpFailureOperation.Search);
        await list.getByRole("option", { name: RETRY_LABEL }).click();
        await expect(
          list.locator(`[data-value="${SEEDED_HIT_ITEM_VALUE}"]`)
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(failure).toHaveCount(0);
      }
    );
  });
});

async function openPalette(page: Page): Promise<void> {
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByPlaceholder(PALETTE_PLACEHOLDER)).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
}

async function withPalette(
  {
    docsHelpFailureGate = false,
    portableSurface,
  }: {
    docsHelpFailureGate?: boolean;
    portableSurface: boolean;
  },
  run: (page: Page, app: ElectronApplication) => Promise<void>
): Promise<void> {
  const { app, page, cleanup } = await launchDesktopApp({
    beforeLaunch: (userDataDir) => {
      seedDesktopFeatureFlags(userDataDir, {
        [DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY]: true,
        [DESKTOP_LABS_NAV_FEATURE_FLAG_KEY]: true,
        [PORTABLE_SEARCH_SURFACE_FLAG_KEY]: portableSurface,
      });
    },
    docsHelpFailureGate,
    userDataPrefix: `desktop-search-surface-v2-${portableSurface ? "on" : "off"}-e2e-`,
  });

  try {
    await run(page, app);
  } finally {
    await cleanup();
  }
}
