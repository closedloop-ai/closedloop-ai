import { expect, test } from "@playwright/test";
import { TOTAL_TOKENS_LABEL } from "@repo/api/src/types/total-tokens-copy.ts";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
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
  armSessionsUsageFailure,
  MAX_TRANSIENT_RECOVERY_ATTEMPTS,
  readGateDispatchCount,
  readGateSettledCount,
  releaseHeldPageDataReads,
  waitForHeldRecoveryAttempt,
} from "./helpers/sessions-page-data-gate";
import {
  CARD_DESCRIPTION_SELECTOR,
  CARD_SELECTOR,
  CARD_TITLE_SELECTOR,
  MOUNT_TIMEOUT_MS,
  STRIP_SELECTOR,
} from "./helpers/summary-strip";

const SEEDED_SESSION_NAME = "iss-4561 usage recovery session";

const KPI_NO_VALUE = "—";

test.describe("Sessions usage recovery in flight (ISS-4561)", () => {
  test("the summary strip stays recovering until the final usage refetch settles", async () => {
    test.setTimeout(300_000);

    const dirs = makeSeededSessionsDirs("desktop-usage-recovery");
    const env = seededSessionsEnv(dirs);

    try {
      const first = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        userDataDir: dirs.userDataDir,
      });
      try {
        await waitForBranchesSchema(dirs.userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(dirs.userDataDir, [
        { sessionId: "iss-4561-usage-recovery", name: SEEDED_SESSION_NAME },
      ]);

      const app = await launchDesktopApp({
        env,
        keepUserDataDir: true,
        sessionsPageDataGate: true,
        userDataDir: dirs.userDataDir,
      });
      try {
        await gotoNav(app.page, "sessions");

        const strip = app.page
          .locator(STRIP_SELECTOR)
          .locator("visible=true")
          .first();
        const tokensCard = strip.locator(CARD_SELECTOR).filter({
          has: app.page.locator(CARD_DESCRIPTION_SELECTOR, {
            hasText: TOTAL_TOKENS_LABEL,
          }),
        });
        const tokensCardValue = tokensCard.locator(CARD_TITLE_SELECTOR);

        await clickDesktopDateRange(app.page, DesktopDateRangeLabel.AllTime);
        await expect(
          app.page.getByRole("link", { name: SEEDED_SESSION_NAME, exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(tokensCardValue).not.toHaveText(KPI_NO_VALUE);

        const openedAt = await armSessionsUsageFailure(app.app);
        await expect
          .poll(() => readGateSettledCount(app.app), {
            timeout: MOUNT_TIMEOUT_MS,
          })
          .toBeGreaterThanOrEqual(openedAt);
        await expect(
          app.page.getByRole("link", { name: SEEDED_SESSION_NAME, exact: true })
        ).toBeVisible();
        await expect(strip).toHaveAttribute("aria-busy", "true");

        let dispatched = await readGateDispatchCount(app.app);
        for (
          let attempt = 1;
          attempt < MAX_TRANSIENT_RECOVERY_ATTEMPTS;
          attempt += 1
        ) {
          dispatched = await waitForHeldRecoveryAttempt(app.app, dispatched);
          await releaseHeldPageDataReads(app.app);
        }

        await waitForHeldRecoveryAttempt(app.app, dispatched);
        await expect(strip).toHaveAttribute("aria-busy", "true");
        await expect(tokensCardValue).not.toHaveText(KPI_NO_VALUE);

        expect(await releaseHeldPageDataReads(app.app)).toBeGreaterThanOrEqual(
          1
        );
        await expect(tokensCardValue).toHaveText(KPI_NO_VALUE, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(strip).not.toHaveAttribute("aria-busy", "true");

        expect(app.pageErrors).toEqual([]);
      } finally {
        await app.cleanup();
      }
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});
