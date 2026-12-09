import { expect, type Locator, type Page, test } from "@playwright/test";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy.ts";
import {
  closeFilterPanel,
  openFilterFieldMenu,
} from "../../../../e2e/helpers/table-toolbar-popover.ts";
import { ARTIFACT_STATUS_DETAIL } from "../../../../packages/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DETAIL_LABELS } from "../../../../packages/api/src/types/artifact-status-display.ts";
import type { SessionListSeed } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  withSeededSessionsList,
} from "./helpers/seeded-sessions-list";

const LIVE_NAME = "iss-10741 running session";
const WAITING_NAME = "iss-10741 awaiting input session";
const STALE_NAME = "iss-10741 long silent session";
const INACTIVE_NAME = "iss-10741 finished session";
const ENDED_ACTIVE_NAME = "iss-11239 ended stored-active session";

const STATUS_FACET = "Status";

const ACTIVE_OPTION =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning];

const ACTIVE_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning];
const WAITING_LABEL = "Waiting";
const STATUS_CELL_SELECTOR = '[data-column-id="status"]';
const INACTIVE_LABEL =
  ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionCompleted];

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

const SILENT_MS = 48 * HOUR_MS;

function seededSessions(): SessionListSeed[] {
  const now = Date.now();
  const iso = (msAgo: number) => new Date(now - msAgo).toISOString();
  return [
    {
      at: iso(HOUR_MS),
      endedAt: null,
      lastActivityAt: iso(HOUR_MS),
      name: LIVE_NAME,
      sessionId: "iss-10741-running",
      status: "active",
      updatedAt: iso(MINUTE_MS),
    },
    {
      at: iso(HOUR_MS),
      awaitingInputSince: iso(30 * MINUTE_MS),
      endedAt: null,
      lastActivityAt: iso(HOUR_MS),
      name: WAITING_NAME,
      sessionId: "iss-10741-awaiting",
      status: "active",
      updatedAt: iso(MINUTE_MS),
    },
    {
      at: iso(SILENT_MS),
      endedAt: null,
      lastActivityAt: iso(SILENT_MS),
      name: STALE_NAME,
      sessionId: "iss-10741-silent",
      status: "active",
      updatedAt: iso(MINUTE_MS),
    },
    {
      at: iso(3 * HOUR_MS),
      endedAt: iso(2 * HOUR_MS),
      lastActivityAt: iso(2 * HOUR_MS),
      name: ENDED_ACTIVE_NAME,
      sessionId: "iss-11239-ended-active",
      status: "active",
      updatedAt: iso(MINUTE_MS),
    },
    {
      at: iso(2 * HOUR_MS),
      lastActivityAt: iso(2 * HOUR_MS),
      name: INACTIVE_NAME,
      sessionId: "iss-10741-finished",
      status: "inactive",
      updatedAt: iso(2 * HOUR_MS),
    },
  ];
}

test.describe("Sessions Active facet over displayed status (ISS-10741)", () => {
  test("rows storing active come back under Active whatever they badge, and a stored-inactive row does not", async () => {
    test.setTimeout(180_000);

    const dirs = makeSeededSessionsDirs("desktop-active-facet-parity");
    try {
      await withSeededSessionsList(dirs, seededSessions(), async (page) => {
        for (const name of [
          LIVE_NAME,
          WAITING_NAME,
          STALE_NAME,
          ENDED_ACTIVE_NAME,
          INACTIVE_NAME,
        ]) {
          await expect(sessionLink(page, name)).toBeVisible({
            timeout: 30_000,
          });
        }

        await expect(statusCell(page, WAITING_NAME)).toContainText(
          ACTIVE_LABEL
        );
        await expect(statusCell(page, WAITING_NAME)).not.toContainText(
          WAITING_LABEL
        );
        await expect(statusCell(page, STALE_NAME)).toContainText(ACTIVE_LABEL);
        await expect(statusCell(page, INACTIVE_NAME)).toContainText(
          INACTIVE_LABEL
        );
        await expect(statusCell(page, ENDED_ACTIVE_NAME)).toContainText(
          ACTIVE_LABEL
        );

        const fields = await openFilterFieldMenu(
          page,
          LIST_TOOLBAR_FILTER_LABEL
        );
        await fields.getByRole("menuitem", { name: STATUS_FACET }).click();
        await page
          .getByRole("menuitem", { exact: true, name: ACTIVE_OPTION })
          .click();
        // The facet rows `preventDefault` their own select so the menus stay
        // open; close them and the panel so they cannot answer a row query with
        // their own controls.
        await closeFilterPanel(page, LIST_TOOLBAR_FILTER_LABEL);

        for (const name of [
          LIVE_NAME,
          WAITING_NAME,
          STALE_NAME,
          ENDED_ACTIVE_NAME,
        ]) {
          await expect(sessionLink(page, name)).toBeVisible({
            timeout: 30_000,
          });
        }

        await expect(statusCell(page, ENDED_ACTIVE_NAME)).toContainText(
          ACTIVE_LABEL
        );
        await expect(sessionLink(page, INACTIVE_NAME)).toHaveCount(0);
      });
    } finally {
      cleanupSeededSessionsDirs(dirs);
    }
  });
});

function rowForSession(page: Page, sessionName: string): Locator {
  return page
    .getByRole("row")
    .filter({ has: page.getByRole("link", { exact: true, name: sessionName }) })
    .locator("visible=true");
}

function sessionLink(page: Page, sessionName: string): Locator {
  return page
    .getByRole("link", { exact: true, name: sessionName })
    .locator("visible=true");
}

function statusCell(page: Page, sessionName: string): Locator {
  return rowForSession(page, sessionName).locator(STATUS_CELL_SELECTOR);
}
