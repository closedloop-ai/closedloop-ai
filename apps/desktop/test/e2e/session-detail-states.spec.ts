import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SESSION_DETAIL_LOADING_SLOT } from "@repo/app/agents/lib/session-detail-slots.ts";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const PRESENT_SESSION = {
  name: "ISS-5593 present session",
  sessionId: "iss-5593-desktop-states-present",
} as const;
const ABSENT_SESSION_ID = "iss-5593-desktop-states-absent";

const NOT_FOUND_TITLE = "Session not found";
const NOT_FOUND_DESCRIPTION =
  "This session isn't in your history. It may have been deleted, or it hasn't synced yet.";
const BACK_TO_SESSIONS_LABEL = "Back to Sessions";
const SESSION_PAGE_HEADING = "Session";
const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const LOADING_SLOT_SELECTOR = `[data-slot="${SESSION_DETAIL_LOADING_SLOT}"]`;
const SESSIONS_LIST_HASH_PATTERN = /#\/sessions$/;
const SESSIONS_RANGE_CONTROL_SELECTOR = '[aria-label="All time"]';
const MOUNT_TIMEOUT_MS = 30_000;
const LOADING_SLOT_SEEN_KEY = "__iss5593LoadingSlotSeen";

test.describe("Session detail missing-session state (ISS-5593)", () => {
  test("an unknown session id renders the honest not-found state, not a blank screen", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5593-states-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5593-states-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5593-states-udd-")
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

      await seedSessionsList(userDataDir, [
        { name: PRESENT_SESSION.name, sessionId: PRESENT_SESSION.sessionId },
      ]);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await armLoadingSlotRecorder(page);
        await gotoHash(page, `/sessions/${PRESENT_SESSION.sessionId}`);
        await expect(
          page.locator(SESSION_TITLE_SELECTOR).locator("visible=true")
        ).toHaveText(PRESENT_SESSION.name, { timeout: MOUNT_TIMEOUT_MS });

        expect(await readLoadingSlotSeen(page)).toBe(true);
        await expect(
          page.locator(LOADING_SLOT_SELECTOR).locator("visible=true")
        ).toHaveCount(0);

        await gotoHash(page, `/sessions/${ABSENT_SESSION_ID}`);

        const notFoundTitle = page
          .getByText(NOT_FOUND_TITLE)
          .locator("visible=true");
        await expect(notFoundTitle).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(
          page.getByText(NOT_FOUND_DESCRIPTION).locator("visible=true")
        ).toBeVisible();
        await expect(
          page
            .getByRole("heading", { name: SESSION_PAGE_HEADING, exact: true })
            .locator("visible=true")
        ).toBeVisible();

        const back = page
          .getByRole("link", { name: BACK_TO_SESSIONS_LABEL, exact: true })
          .locator("visible=true");
        await expect(back).toBeVisible();

        await expect(
          page.locator(SESSION_TITLE_SELECTOR).locator("visible=true")
        ).toHaveCount(0);
        await expect(
          page.locator(LOADING_SLOT_SELECTOR).locator("visible=true")
        ).toHaveCount(0);

        await back.click();
        await expect(page).toHaveURL(SESSIONS_LIST_HASH_PATTERN);
        await expect(
          page
            .locator(SESSIONS_RANGE_CONTROL_SELECTOR)
            .locator("visible=true")
            .first()
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(
          page.getByText(NOT_FOUND_TITLE).locator("visible=true")
        ).toHaveCount(0);

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
    }
  });
});

async function armLoadingSlotRecorder(page: Page): Promise<void> {
  await page.evaluate(
    ({ key, selector }) => {
      const hasLoadingSlot = () => document.querySelector(selector) !== null;
      const globalScope = globalThis as unknown as Record<string, unknown>;
      globalScope[key] = hasLoadingSlot();
      const observer = new MutationObserver(() => {
        if (hasLoadingSlot()) {
          globalScope[key] = true;
        }
      });
      observer.observe(document.body, {
        attributes: true,
        childList: true,
        subtree: true,
      });
    },
    { key: LOADING_SLOT_SEEN_KEY, selector: LOADING_SLOT_SELECTOR }
  );
}

function readLoadingSlotSeen(page: Page): Promise<boolean> {
  return page.evaluate(
    (key) => (globalThis as unknown as Record<string, unknown>)[key] === true,
    LOADING_SLOT_SEEN_KEY
  );
}
