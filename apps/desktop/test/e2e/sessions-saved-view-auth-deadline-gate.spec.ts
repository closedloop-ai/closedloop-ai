import { expect, test } from "@playwright/test";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  probeAuthPushSuppression,
  readAuthPullsHeld,
  releaseDesktopAuthState,
} from "./helpers/desktop-auth-state-gate";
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

const SEEDED_SESSION_NAME = "iss-8288 auth deadline session";

const SAVED_VIEW_STORAGE_KEY = "sessions:saved-view:sessions:desktop";

const SAVED_VIEW = {
  columnOrder: [],
  hiddenColumns: [],
  sortDir: "desc",
  sortKey: "started",
} as const;

const FIRST_READ_TIMEOUT_MS = 60_000;

test("the desktop Sessions list reads under the saved view when the auth bridge never resolves", async () => {
  test.setTimeout(300_000);

  const dirs = makeSeededSessionsDirs("desktop-auth-deadline-gate");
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
      { sessionId: "iss-8288-auth-deadline", name: SEEDED_SESSION_NAME },
    ]);

    const app = await launchDesktopApp({
      desktopAuthStateGate: true,
      env,
      keepUserDataDir: true,
      sessionsPageDataGate: true,
      userDataDir: dirs.userDataDir,
    });
    try {
      await holdPageDataReads(app.app);

      await gotoNav(app.page, "sessions");

      await expect
        .poll(async () => (await readPageDataFilters(app.app)).length, {
          message:
            "the held-auth deadline should open the read gate and issue a Sessions read",
          timeout: FIRST_READ_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);
      await expect
        .poll(async () => (await readListPageFilters(app.app)).length, {
          message:
            "the held-auth deadline should open the read gate and issue the Sessions walk",
          timeout: FIRST_READ_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);

      expect(
        await readAuthPullsHeld(app.app),
        "the auth-state pull must have been parked by the gate"
      ).toBeGreaterThan(0);

      expect(
        await probeAuthPushSuppression(app.app),
        "the auth-state push gate must cover a post-readiness send"
      ).toBeGreaterThan(0);

      const filters = [
        ...(await readPageDataFilters(app.app)),
        ...(await readListPageFilters(app.app)),
      ];
      for (const filter of filters) {
        expect(filter.sortBy).toBe(SAVED_VIEW.sortKey);
        expect(filter.sortDir).toBe(SAVED_VIEW.sortDir);
      }

      await releaseDesktopAuthState(app.app);
      await resumePageDataReads(app.app);
      await expect(
        app.page.getByRole("link", { name: SEEDED_SESSION_NAME, exact: true })
      ).toBeVisible({ timeout: FIRST_READ_TIMEOUT_MS });

      expect(app.pageErrors).toEqual([]);
    } finally {
      await app.cleanup();
    }
  } finally {
    cleanupSeededSessionsDirs(dirs);
  }
});
