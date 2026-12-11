import { expect, test } from "@playwright/test";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  armSessionsListFailure,
  readSessionsListFailureGateStats,
} from "./helpers/sessions-list-failure-gate";

const NEUTRAL_EMPTY_TITLE = "No sessions yet";
const OUTAGE_TITLE = "Couldn't load sessions";
const SYNCING_TITLE = "Getting your sessions ready";

const MOUNT_TIMEOUT_MS = 120_000;

const SETTLED_FAILURE_COUNT = 3;

test.describe("Sessions refetch failure over held data (ISS-7661)", () => {
  test("keeps the held empty state and never renders the outage card", async () => {
    test.setTimeout(300_000);

    const app = await launchDesktopApp({ sessionsListFailureGate: true });
    try {
      await gotoNav(app.page, "sessions");

      await expect(app.page.getByText(NEUTRAL_EMPTY_TITLE).first()).toBeVisible(
        {
          timeout: MOUNT_TIMEOUT_MS,
        }
      );

      const armed = await armSessionsListFailure(app.app);
      expect(armed.succeeded).toBeGreaterThan(0);

      await expect
        .poll(
          async () => (await readSessionsListFailureGateStats(app.app)).failed,
          { timeout: MOUNT_TIMEOUT_MS }
        )
        .toBeGreaterThanOrEqual(SETTLED_FAILURE_COUNT);

      await expect(
        app.page.getByText(NEUTRAL_EMPTY_TITLE).first()
      ).toBeVisible();
      await expect(app.page.getByText(OUTAGE_TITLE)).toHaveCount(0);
      await expect(app.page.getByText(SYNCING_TITLE)).toHaveCount(0);

      expect(app.pageErrors).toEqual([]);
    } finally {
      await app.cleanup();
    }
  });
});
