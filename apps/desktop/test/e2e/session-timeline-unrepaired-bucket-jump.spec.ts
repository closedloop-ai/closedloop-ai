import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";
import {
  type SessionEventSeed,
  seedSessionEvents,
} from "./helpers/seed-session-timeline-events";

const UNREPAIRABLE_SESSION_ID = "iss-5124-untimed-transcript-session";
const UNREPAIRABLE_SESSION_NAME = "ISS-5124 untimed transcript session";
const REPAIRED_SESSION_ID = "iss-5124-timed-transcript-session";
const REPAIRED_SESSION_NAME = "ISS-5124 timed transcript session";
const LONG_SESSION_ID = "iss-12276-long-transcript-session";
const LONG_SESSION_NAME = "ISS-12276 long transcript session";

const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const BAR_SELECTOR = ".sd3-bars2 .sd3-bar2";
const SCROLLER_SELECTOR = ".sd3-scroll";
const TRACE_ANCHOR_SELECTOR = ".st [data-row]";
const TRACE_FLASH_SELECTOR = ".st [data-row].st-flash";
const STICKY_HEAD_SELECTOR = ".sd3-stickyhead";
const HERE_SELECTOR = ".sd3-bars2-wrap .tl-here";
const JUMP_NAME = /^Jump to activity bucket/;
const INERT_NAME = /^Activity bucket/;

const MOUNT_TIMEOUT_MS = 30_000;

const SESSION_START = "2026-06-10T12:00:00.000Z";
const SESSION_END = "2026-06-10T14:00:00.000Z";
const START_MS = Date.parse(SESSION_START);
const EVENT_INTERVAL_MS = 3 * 60_000;

const LONG_EVENT_COUNT = 600;
const LONG_EVENT_INTERVAL_MS = 10_000;
const LONG_INTERLEAVED_EVENT_TYPE = "Notification";

const EVENT_COUNT = 40;

const PROMPT_EVENT_TYPE = "UserPromptSubmit";

const LAST_ROW_TEXT = `ISS-5124 transcript row ${EVENT_COUNT - 1}`;

const PARK_FRACTION = 0.6;

const SCROLL_DRIFT_TOLERANCE_PX = 24;

function eventSeeds(timed: boolean): SessionEventSeed[] {
  return Array.from({ length: EVENT_COUNT }, (_, index) => ({
    createdAt: timed
      ? new Date(START_MS + index * EVENT_INTERVAL_MS).toISOString()
      : null,
    eventType: PROMPT_EVENT_TYPE,
    summary: `ISS-5124 transcript row ${index} — carrying enough prose to give the transcript scroller real content to overflow with`,
    toolName: null,
  }));
}

function longSessionSeeds(): SessionEventSeed[] {
  return Array.from({ length: LONG_EVENT_COUNT }, (_, index) => ({
    createdAt: new Date(
      START_MS + index * LONG_EVENT_INTERVAL_MS
    ).toISOString(),
    eventType:
      index % 2 === 0 ? PROMPT_EVENT_TYPE : LONG_INTERLEAVED_EVENT_TYPE,
    summary: `ISS-12276 transcript row ${index}`,
    toolName: null,
  }));
}

async function seedBothSessions(userDataDir: string): Promise<void> {
  await seedSessionsList(userDataDir, [
    {
      at: SESSION_START,
      endedAt: SESSION_END,
      idle: true,
      name: UNREPAIRABLE_SESSION_NAME,
      sessionId: UNREPAIRABLE_SESSION_ID,
    },
    {
      at: SESSION_START,
      endedAt: SESSION_END,
      idle: true,
      name: REPAIRED_SESSION_NAME,
      sessionId: REPAIRED_SESSION_ID,
    },
    {
      at: SESSION_START,
      endedAt: SESSION_END,
      idle: true,
      name: LONG_SESSION_NAME,
      sessionId: LONG_SESSION_ID,
    },
  ]);
  await seedSessionEvents(
    userDataDir,
    UNREPAIRABLE_SESSION_ID,
    eventSeeds(false)
  );
  await seedSessionEvents(userDataDir, REPAIRED_SESSION_ID, eventSeeds(true));
  await seedSessionEvents(userDataDir, LONG_SESSION_ID, longSessionSeeds());
}

test.describe("session timeline jump honesty on the desktop adapter", () => {
  test("announces jumps only for locally resolved transcript rows", async () => {
    test.setTimeout(300_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5124-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5124-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss5124-udd-")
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

      await seedBothSessions(userDataDir);

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        await openSessionDetail(
          page,
          REPAIRED_SESSION_ID,
          REPAIRED_SESSION_NAME
        );
        await expect(bars(page).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        expect(
          await page.getByRole("button", { name: JUMP_NAME }).count()
        ).toBeGreaterThan(0);

        const jumpableBars = page.getByRole("button", { name: JUMP_NAME });
        for (const bar of await jumpableBars.all()) {
          await expect(bar).toHaveAttribute("aria-disabled", "false");
        }
        await expect(page.locator(`${BAR_SELECTOR}.no-jump`)).toHaveCount(0);

        await openSessionDetail(
          page,
          UNREPAIRABLE_SESSION_ID,
          UNREPAIRABLE_SESSION_NAME
        );
        await expect(bars(page).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await expect(page.getByRole("button", { name: JUMP_NAME })).toHaveCount(
          0
        );
        const barCount = await bars(page).count();
        expect(barCount).toBeGreaterThan(0);
        await expect(
          page.getByRole("button", { name: INERT_NAME })
        ).toHaveCount(barCount);

        await expect(page.locator(`${BAR_SELECTOR}.no-jump`)).toHaveCount(
          barCount
        );
        for (const bar of await page
          .getByRole("button", { name: INERT_NAME })
          .all()) {
          await expect(bar).toHaveAttribute("aria-disabled", "true");
        }

        await expect(page.getByText(LAST_ROW_TEXT)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await assertScrollerOverflows(page);

        await expect(page.locator(TRACE_ANCHOR_SELECTOR).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        await parkScrollerMidway(page);
        const parked = await settleScrollTop(page);
        expect(parked).toBeGreaterThan(0);

        await bars(page).first().dispatchEvent("click");

        expect(
          Math.abs((await settleScrollTop(page)) - parked)
        ).toBeLessThanOrEqual(SCROLL_DRIFT_TOLERANCE_PX);

        await openSessionDetail(page, LONG_SESSION_ID, LONG_SESSION_NAME);
        const longJumps = page.getByRole("button", { name: JUMP_NAME });
        await expect(longJumps.first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(page.locator(TRACE_ANCHOR_SELECTOR).first()).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        const mountedBefore = await maxMountedRow(page);

        await longJumps.last().dispatchEvent("click");

        await expect
          .poll(async () => await landedPlacement(page, mountedBefore ?? 0), {
            timeout: MOUNT_TIMEOUT_MS,
          })
          .toEqual({
            aboveScrollerBottom: true,
            belowStickyHead: true,
            wasOffWindow: true,
          });
        expect(mountedBefore).not.toBeNull();
        await expect(page.locator(HERE_SELECTOR)).toHaveCount(1);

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

function bars(page: Page): Locator {
  return page.locator(BAR_SELECTOR);
}

async function scrollTop(page: Page): Promise<number> {
  return await page
    .locator(SCROLLER_SELECTOR)
    .evaluate((node) => node.scrollTop);
}

async function assertScrollerOverflows(page: Page): Promise<void> {
  await expect(page.locator(SCROLLER_SELECTOR)).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
  const overflow = await page
    .locator(SCROLLER_SELECTOR)
    .evaluate((node) => node.scrollHeight - node.clientHeight);
  expect(overflow).toBeGreaterThan(0);
}

async function parkScrollerMidway(page: Page): Promise<void> {
  await page.locator(SCROLLER_SELECTOR).evaluate((node, fraction) => {
    node.scrollTop = Math.floor(
      (node.scrollHeight - node.clientHeight) * fraction
    );
  }, PARK_FRACTION);
}

async function settleScrollTop(page: Page): Promise<number> {
  let previous = await scrollTop(page);
  await expect
    .poll(async () => {
      const current = await scrollTop(page);
      const isStable = current === previous;
      previous = current;
      return isStable;
    })
    .toBe(true);
  return previous;
}

async function openSessionDetail(
  page: Page,
  sessionId: string,
  sessionName: string
): Promise<void> {
  await gotoHash(page, `/sessions/${sessionId}`);
  await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(sessionName, {
    timeout: MOUNT_TIMEOUT_MS,
  });
}

async function maxMountedRow(page: Page): Promise<number | null> {
  return await page
    .locator(SCROLLER_SELECTOR)
    .evaluate((scroller, selector) => {
      const rows = Array.from(
        scroller.querySelectorAll<HTMLElement>(selector),
        (node) => Number(node.dataset.row)
      ).filter(Number.isFinite);
      return rows.length > 0 ? Math.max(...rows) : null;
    }, TRACE_ANCHOR_SELECTOR);
}

async function landedPlacement(page: Page, mountedBefore: number) {
  return await page.locator(SCROLLER_SELECTOR).evaluate(
    (scroller, { flashSelector, mountedMax, stickySelector }) => {
      const landed = scroller.querySelector<HTMLElement>(flashSelector);
      if (!landed) {
        return null;
      }
      const top = landed.getBoundingClientRect().top;
      const stickyBottom =
        scroller.querySelector(stickySelector)?.getBoundingClientRect()
          .bottom ?? scroller.getBoundingClientRect().top;
      return {
        aboveScrollerBottom: top < scroller.getBoundingClientRect().bottom,
        belowStickyHead: top >= stickyBottom - 1,
        wasOffWindow: Number(landed.dataset.row) > mountedMax,
      };
    },
    {
      flashSelector: TRACE_FLASH_SELECTOR,
      mountedMax: mountedBefore,
      stickySelector: STICKY_HEAD_SELECTOR,
    }
  );
}
