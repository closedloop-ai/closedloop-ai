import { expect, test } from "@playwright/test";
import { SESSIONS_LIST_LOADING_LABEL } from "@repo/app/agents/components/sessions/sessions-list-loading-labels.ts";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";
import {
  holdPageDataReads,
  readListPageFilters,
  readPageDataFilters,
  resumePageDataReads,
} from "./helpers/sessions-page-data-gate";

const SEEDED_SESSION_NAME = "iss-6382 restore gate session";

const SAVED_VIEW_STORAGE_KEY = "sessions:saved-view:sessions:desktop";

const SAVED_VIEW = {
  columnOrder: [],
  hiddenColumns: [],
  sortDir: "desc",
  sortKey: "started",
} as const;

const LOADING_LABEL = SESSIONS_LIST_LOADING_LABEL;

const ONBOARDING_EMPTY_TITLE = "No sessions yet";

test("the desktop Sessions list's first read uses the saved view, and the wait renders as loading, not empty", async () => {
  test.setTimeout(300_000);

  const dirs = makeSeededSessionsDirs("desktop-restore-gate");
  const env = seededSessionsEnv(dirs);

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
      await first.page.evaluate(
        ({ key, value }) => {
          globalThis.localStorage.setItem(key, JSON.stringify(value));
        },
        { key: SAVED_VIEW_STORAGE_KEY, value: SAVED_VIEW }
      );
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(dirs.userDataDir, [
      { sessionId: "iss-6382-restore-gate", name: SEEDED_SESSION_NAME },
    ]);

    const app = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      sessionsPageDataGate: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await holdPageDataReads(app.app);

      await gotoNav(app.page, "sessions");

      await expect(
        app.page.getByText(LOADING_LABEL, { exact: true }).first()
      ).toBeVisible({ timeout: 60_000 });
      await expect(
        app.page.getByText(ONBOARDING_EMPTY_TITLE, { exact: true })
      ).toHaveCount(0);

      await resumePageDataReads(app.app);
      await expect(
        app.page.getByRole("link", { name: SEEDED_SESSION_NAME, exact: true })
      ).toBeVisible({ timeout: 60_000 });

      const filters = await readPageDataFilters(app.app);
      const walkFilters = await readListPageFilters(app.app);
      expect(filters.length).toBeGreaterThan(0);
      expect(walkFilters.length).toBeGreaterThan(0);
      for (const filter of [...filters, ...walkFilters]) {
        expect(filter.sortBy).toBe(SAVED_VIEW.sortKey);
        expect(filter.sortDir).toBe(SAVED_VIEW.sortDir);
      }
      expect(app.pageErrors).toEqual([]);
    } finally {
      await app.cleanup();
    }
  } finally {
    cleanupSeededSessionsDirs(dirs);
  }
});
