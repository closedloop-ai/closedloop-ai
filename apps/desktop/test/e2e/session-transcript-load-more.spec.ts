/**
 * ISS-9857 / ISS-14591: the DESKTOP (Electron) adapter's walk of the transcript
 * past the detail read's 10,000-event prefix, through the
 * `desktop:shared-agent-sessions:events` IPC page, with no click.
 *
 * WHY A DESKTOP SPEC AND NO WEB TWIN. The control renders only on the panel's
 * Projection branch (a detail with no parsed transcript), and on the web that
 * branch never renders — a cloud detail always carries a main transcript
 * summary. The desktop-local read is where a 10,001-event session projects
 * from raw rows, so this is the surface the affordance is reachable on
 * (`apps/desktop/AGENTS.md` → E2E Coverage for UI Surfaces).
 *
 * HOW THE CORPUS IS SHAPED. The seeded stream is `SESSION_DETAIL_EVENT_MAX_ROWS
 * + 1` rows, so the detail serves exactly the prefix and reports
 * `eventsTruncated`. The last prefix row and the one row past it SHARE a
 * `created_at`: the client mints its first cursor from the prefix's last row,
 * so this pair is the boundary the `(created_at, id)` keyset must decide by id
 * alone — a `created_at`-only page would skip the beyond-row or repeat the
 * prefix's last. Event ids are zero-padded so their text order matches their
 * index order, which is what makes that tiebreak deterministic.
 *
 * The bulk of the prefix is tool events, which the projection coalesces into
 * one `tools` card, so the DOM stays small; the rows that must be found by
 * text are prompt rows, which each render as their own turn.
 *
 * Prerequisites:
 *   - The app must be built first: `pnpm -C apps/desktop build`
 *   - Run via: npx playwright test --config apps/desktop/playwright.config.ts
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { SESSION_DETAIL_EVENT_MAX_ROWS } from "@repo/api/src/types/agent-session-detail-limits.ts";
import {
  LOAD_MORE_EVENTS_ERROR,
  LOAD_MORE_EVENTS_LABEL,
  LOADING_MORE_EVENTS_LABEL,
} from "@repo/app/agents/components/detail/transcript-load-more-copy.ts";
import { z } from "zod";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import {
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForColumnsPresent,
} from "./helpers/desktop-seed-core";
import { mergeE2eFeatureFlagAssignment } from "./helpers/e2e-feature-flag-assignment-seed";
import {
  recordDbChangedPushes,
  waitForLiveBridgeQuiescence,
} from "./helpers/live-bridge-quiescence";
import { createReadinessFailureDiagnostic } from "./helpers/readiness-failure-diagnostic";
import {
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SESSION_ID = "iss-9857-load-more-session";
const SESSION_NAME = "ISS-9857 load more session";

const SESSION_START = "2026-06-10T12:00:00.000Z";
const SESSION_END = "2026-06-10T14:00:00.000Z";
const START_MS = Date.parse(SESSION_START);

const EVENT_COUNT = SESSION_DETAIL_EVENT_MAX_ROWS + 1;

const LAST_PREFIX_INDEX = SESSION_DETAIL_EVENT_MAX_ROWS - 1;

const BEYOND_INDEX = SESSION_DETAIL_EVENT_MAX_ROWS;

const PROMPT_EVENT_TYPE = "UserPromptSubmit";
const TOOL_EVENT_TYPES = ["PreToolUse", "PostToolUse"] as const;
const TOOL_NAME = "SeedTool";

const PREFIX_LANDMARK_TEXT = "ISS-9857 first prefix row";
const LAST_PREFIX_TEXT = "ISS-9857 last prefix row";
const BEYOND_PREFIX_TEXT = "ISS-9857 beyond the prefix";

const END_OF_READ_NOTE = /^End of what we could read/;
const LOAD_MORE_NAME = LOAD_MORE_EVENTS_LABEL;
const LOADING_MORE_NAME = LOADING_MORE_EVENTS_LABEL;

const LOAD_MORE_ERROR = LOAD_MORE_EVENTS_ERROR;

const INSERT_CHUNK_ROWS = 500;
const EVENTS_TABLE = "events";
const EVENT_REQUIRED_COLUMNS = [
  "id",
  "session_id",
  "event_type",
  "tool_name",
  "summary",
  "created_at",
] as const;

const MOUNT_TIMEOUT_MS = 60_000;

const SCHEMA_TIMEOUT_MS = 120_000;
const settledStartupSchema = z.object({
  dashboardReady: z.literal(true),
  maintenance: z.object({ active: z.literal(false) }),
});

type EventRow = {
  id: string;
  eventType: string;
  toolName: string | null;
  summary: string;
  createdAt: string;
};

function eventId(index: number): string {
  return `${SESSION_ID}-event-${String(index).padStart(5, "0")}`;
}

function eventRows(): EventRow[] {
  const rows: EventRow[] = [];
  for (let index = 0; index < EVENT_COUNT; index++) {
    const atIndex = index === BEYOND_INDEX ? LAST_PREFIX_INDEX : index;
    const createdAt = new Date(START_MS + atIndex).toISOString();
    if (index === 0) {
      rows.push(promptRow(index, PREFIX_LANDMARK_TEXT, createdAt));
    } else if (index === LAST_PREFIX_INDEX) {
      rows.push(promptRow(index, LAST_PREFIX_TEXT, createdAt));
    } else if (index === BEYOND_INDEX) {
      rows.push(promptRow(index, BEYOND_PREFIX_TEXT, createdAt));
    } else {
      rows.push({
        id: eventId(index),
        eventType: TOOL_EVENT_TYPES[index % TOOL_EVENT_TYPES.length] ?? "",
        toolName: TOOL_NAME,
        summary: `tool call ${index}`,
        createdAt,
      });
    }
  }
  return rows;
}

function promptRow(
  index: number,
  summary: string,
  createdAt: string
): EventRow {
  return {
    id: eventId(index),
    eventType: PROMPT_EVENT_TYPE,
    toolName: null,
    summary,
    createdAt,
  };
}

async function seedEventStream(userDataDir: string): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForColumnsPresent(
      client,
      EVENTS_TABLE,
      EVENT_REQUIRED_COLUMNS,
      SEED_SCHEMA_TIMEOUT_MS
    );
    const rows = eventRows();
    const statements: { sql: string; args: (string | null)[] }[] = [];
    for (let start = 0; start < rows.length; start += INSERT_CHUNK_ROWS) {
      const chunk = rows.slice(start, start + INSERT_CHUNK_ROWS);
      statements.push({
        sql: `INSERT INTO events
                (id, session_id, event_type, tool_name, summary, created_at)
              VALUES ${chunk.map(() => "(?, ?, ?, ?, ?, ?)").join(", ")}`,
        args: chunk.flatMap((row) => [
          row.id,
          SESSION_ID,
          row.eventType,
          row.toolName,
          row.summary,
          row.createdAt,
        ]),
      });
    }
    await client.batch(statements, "write");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

async function openSeededSession(page: Page): Promise<void> {
  await gotoHash(page, `/sessions/${SESSION_ID}`);
  await expect(page.getByText(SESSION_NAME).first()).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });

  await expect(page.getByText(PREFIX_LANDMARK_TEXT)).toBeVisible({
    timeout: MOUNT_TIMEOUT_MS,
  });
  await expect(page.getByText(LAST_PREFIX_TEXT)).toBeVisible();
}

test.describe("Session transcript load more (desktop adapter)", () => {
  test("walks past the detail prefix without a click", async () => {
    test.setTimeout(420_000);

    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-iss9857-udd-")
    );

    try {
      const first =
        await test.step("launch the original transcript schema or subject", () =>
          launchDesktopApp({
            keepUserDataDir: true,
            userDataDir,
          }));
      try {
        await test.step("await original branch schema", () =>
          waitForBranchesSchema(userDataDir, SCHEMA_TIMEOUT_MS));
      } finally {
        await first.cleanup();
      }

      await test.step("seed the original transcript Sessions row", () =>
        seedSessionsList(userDataDir, [
          {
            at: SESSION_START,
            endedAt: SESSION_END,
            idle: true,
            name: SESSION_NAME,
            sessionId: SESSION_ID,
          },
        ]));
      await seedEventStream(userDataDir);

      // Launch 2 — read the seeded stream.
      const withFlag =
        await test.step("launch the original transcript schema or subject", () =>
          launchDesktopApp({
            beforeLaunch: (dir) => mergeE2eFeatureFlagAssignment(dir, {}),
            keepUserDataDir: true,
            userDataDir,
          }));
      try {
        await recordDbChangedPushes(withFlag.page);

        await waitForStartupMaintenance(withFlag.page);
        await openSeededSession(withFlag.page);

        // `desktop:db:changed`, and each push refetches the detail the walk
        // extends. Let the bridge go quiet so the assertions below read a
        // settled trace.
        await waitForLiveBridgeQuiescence(withFlag.page);

        // Nothing is clicked: the walk follows the pages on its own once the
        // prefix is on screen.

        await expect(withFlag.page.getByText(BEYOND_PREFIX_TEXT)).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(withFlag.page.getByText(LAST_PREFIX_TEXT)).toBeVisible();

        await expect(withFlag.page.getByText(END_OF_READ_NOTE)).toHaveCount(0);
        await expect(
          withFlag.page.getByRole("button", { name: LOAD_MORE_NAME })
        ).toHaveCount(0);
        await expect(
          withFlag.page.getByRole("button", { name: LOADING_MORE_NAME })
        ).toHaveCount(0);
        await expect(loadMoreError(withFlag.page)).toHaveCount(0);

        await withFlag.page.locator(".sd3-scroll").evaluate((scroller) => {
          scroller.scrollTop = scroller.scrollHeight;
        });
        await expect(
          withFlag.page.getByText(BEYOND_PREFIX_TEXT)
        ).toBeInViewport();
        await withFlag.page.screenshot({
          path: test
            .info()
            .outputPath("session-transcript-load-more-exhausted.png"),
        });

        expect(withFlag.pageErrors).toEqual([]);
      } finally {
        await withFlag.cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
});

function loadMoreError(page: Page) {
  return page.getByRole("alert").filter({ hasText: LOAD_MORE_ERROR });
}

async function waitForStartupMaintenance(page: Page): Promise<void> {
  const diagnostic = createReadinessFailureDiagnostic(
    test.info(),
    "transcript-startup-last-report"
  );
  try {
    await test.step("await original dashboard and maintenance readiness", async () => {
      await expect
        .poll(
          async () => {
            const status = await page.evaluate(() => {
              const desktopApi = Reflect.get(globalThis, "desktopApi") as {
                getRuntimeStatus?: () => unknown;
              };
              return desktopApi.getRuntimeStatus?.();
            });
            diagnostic.observe(status);
            return settledStartupSchema.safeParse(status).success;
          },
          { timeout: MOUNT_TIMEOUT_MS }
        )
        .toBe(true);
    });
  } catch (error) {
    await diagnostic.attach().catch(() => undefined);
    throw error;
  }
}
