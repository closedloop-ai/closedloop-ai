import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SESSION_DETAIL_LOADING_LABEL } from "@repo/app/agents/lib/session-detail-slots.ts";
import {
  breadcrumbNav,
  breadcrumbParentLink,
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoHash,
  gotoNav,
  launchDesktopApp,
  openDetailFromList,
} from "./helpers/desktop-app";
import {
  type SessionListSeed,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_A = {
  sessionId: "iss-4836-session-a",
  name: "iss-4836 alpha session",
} satisfies SessionListSeed;
const SESSION_B = {
  sessionId: "iss-4836-session-b",
  name: "iss-4836 bravo session",
} satisfies SessionListSeed;

const SESSIONS_CRUMB = "Sessions";
const PENDING_SESSION_CRUMB_LABEL = SESSION_DETAIL_LOADING_LABEL;

test.describe("Sessions detail route switch (ISS-4836 / ISS-4772)", () => {
  test("switching detail A → B lands on B and resolves B's own name, not A's", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-detail-switch-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-detail-switch-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-detail-switch-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedSessionsList(userDataDir, [SESSION_A, SESSION_B]);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

        const rowA = page.getByRole("link", { name: SESSION_A.name });
        await expect(rowA).toBeVisible({ timeout: 30_000 });
        await expect(
          page.getByRole("link", { name: SESSION_B.name })
        ).toBeVisible({ timeout: 30_000 });

        await armPendingCrumbRecorder(page);
        await openDetailFromList(
          page,
          page.getByRole("link", { name: SESSION_B.name }),
          SESSIONS_CRUMB
        );
        await expect(
          breadcrumbNav(page).getByText(SESSION_B.name, { exact: true })
        ).toBeVisible({ timeout: 30_000 });

        expect(await readPendingCrumbSeen(page)).toBe(true);

        await gotoNav(page, "sessions");
        await expect(rowA).toBeVisible({ timeout: 30_000 });
        await rowA.first().click();
        await expect(breadcrumbParentLink(page, SESSIONS_CRUMB)).toBeVisible({
          timeout: 30_000,
        });
        await expect(
          breadcrumbNav(page).getByText(SESSION_A.name, { exact: true })
        ).toBeVisible({ timeout: 30_000 });

        await gotoHash(page, `/sessions/${SESSION_B.sessionId}`);

        await expect(
          breadcrumbNav(page).getByText(SESSION_B.name, { exact: true })
        ).toBeVisible({ timeout: 30_000 });
        await expect(
          breadcrumbNav(page).getByText(SESSION_A.name, { exact: true })
        ).toHaveCount(0);
        await expect(breadcrumbParentLink(page, SESSIONS_CRUMB)).toBeVisible();

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});

const PENDING_CRUMB_SEEN_KEY = "__iss4836PendingCrumbSeen";

async function armPendingCrumbRecorder(page: Page): Promise<void> {
  await page.evaluate(
    ({ key, label }) => {
      const hasPendingCrumb = () =>
        document.querySelector(
          `[data-slot="breadcrumb"] [data-slot="breadcrumb-page"][aria-label="${label}"]`
        ) !== null;
      const globalScope = globalThis as unknown as Record<string, unknown>;
      globalScope[key] = hasPendingCrumb();
      const observer = new MutationObserver(() => {
        if (hasPendingCrumb()) {
          globalScope[key] = true;
        }
      });
      observer.observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    },
    { key: PENDING_CRUMB_SEEN_KEY, label: PENDING_SESSION_CRUMB_LABEL }
  );
}

function readPendingCrumbSeen(page: Page): Promise<boolean> {
  return page.evaluate(
    (key) => (globalThis as unknown as Record<string, unknown>)[key] === true,
    PENDING_CRUMB_SEEN_KEY
  );
}
