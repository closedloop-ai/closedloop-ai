import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  gotoHash,
  launchDesktopApp,
  openSessionDetails,
} from "./helpers/desktop-app";
import {
  seedSessionActivitySegments,
  waitForActivitySegmentsSchema,
} from "./helpers/seed-activity-segments";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_ID = "iss-5593-desktop-detail-surface-session";
const SESSION_NAME = "ISS-5593 desktop detail surface";

const SESSION_END_MS = Date.now() - 60 * 60_000;
const SESSION_START_MS = SESSION_END_MS - 20 * 60_000;
const IMPLEMENT_END_MS = SESSION_END_MS - 5 * 60_000;
const SESSION_START = new Date(SESSION_START_MS).toISOString();
const SESSION_END = new Date(SESSION_END_MS).toISOString();
const ESTIMATED_COST = 4.82;

const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const SYNC_ROW_NAME = "Sync";

const TRACE_COUNT_LABEL = "1 event · 2 tool calls";

const TRACE_TURN_SUMMARY = "Ran 2 tools";

const CACHE_WRITE_TTL_SPLIT = { ephemeral1h: 150, ephemeral5m: 250 } as const;
const CACHE_WRITE_VALUE = "250 (5m TTL) | 150 (1h TTL)";
const MOUNT_TIMEOUT_MS = 30_000;

test.describe("Session detail full surface, Electron adapter (ISS-5593)", () => {
  test("the local read projects trace, activity and sync evidence", async () => {
    test.setTimeout(240_000);
    await withSurfaceSession(async (page) => {
      const bars = visible(page, "button.sd3-bar2");
      await expect(bars.first()).toBeVisible();

      await expect(visible(page, ".sd3-tracehead .sd3-th-count")).toHaveText(
        TRACE_COUNT_LABEL
      );

      await expect(visible(page, ".sd3-trace")).toContainText(
        TRACE_TURN_SUMMARY
      );

      const details = await openSessionDetails(page);
      await expect(
        details.getByRole("group", { exact: true, name: SYNC_ROW_NAME })
      ).toBeVisible();
    });
  });

  test("the local read projects the cache-write TTL split", async () => {
    test.setTimeout(240_000);
    await withSurfaceSession(async (page) => {
      const details = await openSessionDetails(page);
      await expect(details).toContainText(CACHE_WRITE_VALUE);
    });
  });
});

async function withSurfaceSession(
  run: (page: Page) => Promise<void>
): Promise<void> {
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss5593-surface-claude-")
  );

  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss5593-surface-codex-")
  );
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-iss5593-surface-udd-")
  );

  try {
    const first = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
      await waitForActivitySegmentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedSessionsList(userDataDir, [
      {
        at: SESSION_START,

        activityEventAt: SESSION_END,

        cacheWriteTtlSplit: CACHE_WRITE_TTL_SPLIT,
        endedAt: SESSION_END,
        estimatedCost: ESTIMATED_COST,
        lastActivityAt: SESSION_END,
        name: SESSION_NAME,
        sessionId: SESSION_ID,
      },
    ]);

    await seedSessionActivitySegments(userDataDir, SESSION_ID, [
      {
        confidence: 0.82,
        endMs: IMPLEMENT_END_MS,
        phase: "implement",
        startMs: SESSION_START_MS,
      },
      {
        confidence: 0.61,
        endMs: SESSION_END_MS,
        phase: "validate",
        startMs: IMPLEMENT_END_MS,
      },
    ]);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
      keepUserDataDir: true,
      userDataDir,
    });

    try {
      await gotoHash(page, `/sessions/${SESSION_ID}`);
      await expect(visible(page, SESSION_TITLE_SELECTOR)).toHaveText(
        SESSION_NAME,
        { timeout: MOUNT_TIMEOUT_MS }
      );

      await run(page);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}

function visible(page: Page, selector: string) {
  return page.locator(selector).locator("visible=true");
}
