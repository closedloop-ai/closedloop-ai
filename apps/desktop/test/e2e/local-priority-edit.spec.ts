import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PRIORITY_LABELS } from "@closedloop-ai/design-system/lib/priority-order.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { Priority } from "@repo/api/src/types/common.ts";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  gotoNav,
  launchDesktopApp,
} from "./helpers/desktop-app";
import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  openSeedClient,
} from "./helpers/desktop-seed-core";
import {
  seedNoPullRequestBranch,
  seedSessionsList,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEEDED_PRIORITY = Priority.Low;
const EDITED_PRIORITY = Priority.High;

const SESSION_SEED = {
  sessionId: "iss-10332-local-priority-session",
  name: "iss-10332 local priority session",
} as const;

const BRANCH_SEED = {
  repoFullName: "acme/priority-local",
  branchName: "iss-10332-local-priority-branch",
  sessionId: "iss-10332-local-priority-branch-session",
} as const;

const PRIORITY_MARK_SELECTOR = '[data-slot="artifact-priority"]';
const WRITE_SETTLE_TIMEOUT_MS = 15_000;

test.describe("Local priority edit (ISS-10332, launched Desktop)", () => {
  test("Sessions: a local row's priority edit reaches SQLite and survives a reload", async () => {
    test.setTimeout(180_000);
    await withSeededLocalStore(
      "sessions",
      async (userDataDir) => {
        await seedSessionsList(userDataDir, [SESSION_SEED]);
        await runSql(
          userDataDir,
          "UPDATE sessions SET priority = ? WHERE id = ?",
          [SEEDED_PRIORITY, SESSION_SEED.sessionId]
        );
      },
      async (page, userDataDir) => {
        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
        const row = () =>
          visibleRowWith(
            page,
            page.getByRole("link", { name: SESSION_SEED.name, exact: true })
          );

        await editPriorityAndReadBack(page, row, () =>
          readSingleValue(
            userDataDir,
            "SELECT priority AS value FROM sessions WHERE id = ?",
            [SESSION_SEED.sessionId]
          )
        );
      }
    );
  });

  test("Branches: a local row's priority edit reaches SQLite and survives a reload", async () => {
    test.setTimeout(180_000);
    await withSeededLocalStore(
      "branches",
      async (userDataDir) => {
        await seedNoPullRequestBranch(userDataDir, {
          ...BRANCH_SEED,
          activityAt: new Date().toISOString(),
        });
        await runSql(
          userDataDir,
          "UPDATE artifacts SET priority = ? WHERE kind = 'branch' AND branch_name = ?",
          [SEEDED_PRIORITY, BRANCH_SEED.branchName]
        );
      },
      async (page, userDataDir) => {
        await gotoNav(page, "branches");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
        const row = () =>
          visibleRowWith(
            page,
            page
              .locator('a[href^="#/branches/"]')
              .filter({ hasText: BRANCH_SEED.branchName })
          );

        await editPriorityAndReadBack(page, row, () =>
          readSingleValue(
            userDataDir,
            "SELECT priority AS value FROM artifacts WHERE kind = 'branch' AND branch_name = ?",
            [BRANCH_SEED.branchName]
          )
        );
      }
    );
  });
});

async function withSeededLocalStore(
  prefix: string,
  seed: (userDataDir: string) => Promise<void>,
  drive: (page: Page, userDataDir: string) => Promise<void>
): Promise<void> {
  const tmp = (label: string) =>
    fs.mkdtempSync(
      path.join(os.tmpdir(), `desktop-local-priority-${prefix}-${label}-`)
    );
  const claudeHome = tmp("claude");
  const codexHome = tmp("codex");
  const userDataDir = tmp("udd");
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };
  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForBranchesSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seed(userDataDir);

    const { page, pageErrors, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await drive(page, userDataDir);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { recursive: true, force: true });
    fs.rmSync(claudeHome, { recursive: true, force: true });
    fs.rmSync(codexHome, { recursive: true, force: true });
  }
}

function visibleRowWith(page: Page, anchor: Locator): Locator {
  return page
    .getByRole("row")
    .filter({ visible: true })
    .filter({ has: anchor });
}

async function editPriorityAndReadBack(
  page: Page,
  row: () => Locator,
  readStored: () => Promise<unknown>
): Promise<void> {
  const mark = () => row().locator(PRIORITY_MARK_SELECTOR);

  await expect(mark()).toHaveText(PRIORITY_LABELS[SEEDED_PRIORITY], {
    timeout: 30_000,
  });

  const trigger = row()
    .getByRole("button")
    .filter({ has: page.locator(PRIORITY_MARK_SELECTOR) });
  await expect(trigger).toHaveAttribute("aria-haspopup", "menu");
  await trigger.click();
  await page
    .getByRole("menuitem", { name: PRIORITY_LABELS[EDITED_PRIORITY] })
    .click();

  await expect(mark()).toHaveText(PRIORITY_LABELS[EDITED_PRIORITY]);
  await expect
    .poll(readStored, { timeout: WRITE_SETTLE_TIMEOUT_MS })
    .toBe(EDITED_PRIORITY);
  await expect(mark()).toHaveText(PRIORITY_LABELS[EDITED_PRIORITY]);

  await page.reload();
  await expect(mark()).toHaveText(PRIORITY_LABELS[EDITED_PRIORITY], {
    timeout: 30_000,
  });
}

async function runSql(
  userDataDir: string,
  sql: string,
  args: string[]
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    const result = await client.execute({ sql, args });
    expect(result.rowsAffected).toBeGreaterThan(0);
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

async function readSingleValue(
  userDataDir: string,
  sql: string,
  args: string[]
): Promise<unknown> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    const result = await client.execute({ sql, args });
    return result.rows[0]?.value ?? null;
  } finally {
    client.close();
  }
}
