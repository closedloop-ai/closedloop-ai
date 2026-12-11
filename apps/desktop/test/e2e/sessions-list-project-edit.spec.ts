import { PRIORITY_LABELS } from "@closedloop-ai/design-system/lib/vocabulary/priority-order.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { AgentSessionBulkAssignField } from "@repo/api/src/types/agent-session-bulk-assign.ts";
import { ARTIFACT_BULK_ACTION_BAR_FLAG_KEY } from "@repo/api/src/types/artifact-bulk-action-bar-flag.ts";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract.ts";
import { BatchPriorityArtifactKind } from "@repo/api/src/types/batch-priority-kind.ts";
import { Priority } from "@repo/api/src/types/common.ts";
import {
  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_LABEL,
} from "@repo/app/agents/lib/sessions-table-columns.ts";
import { z } from "zod";
import { expectContentSizedProjectPicker } from "../../../../e2e/helpers/project-picker-panel";
import { SESSIONS_NOUN } from "../../../../packages/app/agents/lib/sessions-noun";
import { BULK_PRIORITY_ACTION_LABEL } from "../../../../packages/app/shared/bulk-actions/bulk-selection-copy";
import { MOVE_TO_PROJECT_BULK_ACTION_LABEL } from "../../../../packages/app/shared/bulk-actions/move-to-project-presentation";
import { selectionSentence } from "../../../../packages/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import { seedAuthenticatedDesktopSession } from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoNavSettled,
} from "./helpers/desktop-app";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";
import { sessionsListProjectCloudRoutes } from "./helpers/sessions-list-project-cloud";
import {
  FILED_PROJECT,
  LIST_SESSION_ID,
  LIST_SESSION_NAME,
  SECOND_SESSION_ID,
  TARGET_PROJECT,
} from "./helpers/sessions-list-project-writes";

const ARM_TIMEOUT_MS = 240_000;
const MOUNT_TIMEOUT_MS = 30_000;
const SESSIONS_NAV_ID = "sessions";
const BULK_ASSIGN_BODY = z
  .object({
    sessionIds: z.array(z.string()),
    field: z.string(),
    value: z.null(),
  })
  .strict();
const BATCH_PRIORITY_BODY = z
  .object({
    kind: z.string(),
    documentIds: z.array(z.string()),
    expectedPriorityById: z.record(z.string(), z.null()),
    priority: z.string(),
    surface: z.string(),
  })
  .strict();

const CLEAR_ITEM_NAME = "Clear selection";

const REMOVE_PROJECT_OPTION = "Remove project";

const EARLIER_OVERLAY_CONTENT_SELECTOR = [
  '[data-slot="dropdown-menu-content"]',
  '[data-slot="tooltip-content"]',
  '[data-slot="popover-content"]',
].join(", ");

test("Signed in, the Sessions list files a session into a project through the bridge", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  await withSignedInSessionsList(
    "iss-12454-project-edit",
    {},
    async ({ cloud, page, pageErrors, panel, row }) => {
      const cell = await revealProjectCell(page, panel, row);

      await cell.getByRole("combobox").click();

      const projectNames = [TARGET_PROJECT.name, FILED_PROJECT.name];
      await expect
        .poll(async () => {
          const texts = await page.getByRole("option").allTextContents();
          return texts.flatMap((text) => {
            const name = projectNames.find((candidate) =>
              text.startsWith(candidate)
            );
            return name ? [name] : [];
          });
        })
        .toEqual(projectNames);
      await page.getByRole("option", { name: TARGET_PROJECT.name }).click();

      await expect
        .poll(() => cloud.writes.length, { timeout: MOUNT_TIMEOUT_MS })
        .toBe(1);

      expect(cloud.writes[0]?.body).toEqual({
        artifactId: LIST_SESSION_ID,
        targetProjectId: TARGET_PROJECT.id,
        includeDownstream: false,
        expectedProjectId: FILED_PROJECT.id,

        surface: ArtifactStatusEditSurface.InlineCell,
      });

      await expect(cell).toContainText(TARGET_PROJECT.name, {
        timeout: MOUNT_TIMEOUT_MS,
      });

      expect(cloud.unauthorizedCount()).toBe(0);
      expect(pageErrors).toEqual([]);
    }
  );
});

test("ISS-13570 AC-1 Signed in, the Owning project cell moves a filed session back to no project", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  await withSignedInSessionsList(
    "iss-13570-project-clear-cell",
    {},
    async ({ cloud, page, pageErrors, panel, row }) => {
      const cell = await revealProjectCell(page, panel, row);

      await cell.getByRole("combobox").click();
      await page
        .getByRole("option", { exact: true, name: CLEAR_ITEM_NAME })
        .click();

      await expect
        .poll(() => cloud.writes.length, { timeout: MOUNT_TIMEOUT_MS })
        .toBe(1);
      expect(cloud.writes[0]?.body).toEqual({
        artifactId: LIST_SESSION_ID,
        targetProjectId: null,
        includeDownstream: false,
        expectedProjectId: FILED_PROJECT.id,
        surface: ArtifactStatusEditSurface.InlineCell,
      });

      await expect(cell).not.toContainText(FILED_PROJECT.name, {
        timeout: MOUNT_TIMEOUT_MS,
      });
      await expect(cell.getByRole("combobox")).toBeVisible();
      expect(cloud.unauthorizedCount()).toBe(0);
      expect(pageErrors).toEqual([]);
    }
  );
});

test("ISS-14218: the Desktop Owning project picker fits its content and closes on Escape", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  await withSignedInSessionsList(
    "iss-14218-project-picker",
    {},
    async ({ cloud, page, panel, row }) => {
      const cell = await revealProjectCell(page, panel, row);
      await waitForEarlierOverlaysToUnmount(page, cloud);
      await expectContentSizedProjectPicker(
        page,
        cell.getByRole("combobox"),
        TARGET_PROJECT.name
      );
    }
  );
});

test("ISS-13570 AC-1 Signed in, the bulk bar's Remove project moves the selection to no project", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  await withSignedInSessionsList(
    "iss-13570-project-clear-bulk",

    // (the cloud-primary source), plus the key that gives

    {
      [ARTIFACT_BULK_ACTION_BAR_FLAG_KEY]: true,
    },
    async ({ cloud, page, pageErrors, panel, row }) => {
      const cell = await revealProjectCell(page, panel, row);

      const bar = await selectBothSessions(page, panel, cloud);
      const move = bar.getByRole("button", {
        exact: true,
        name: MOVE_TO_PROJECT_BULK_ACTION_LABEL,
      });
      try {
        await expect(move).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      } catch (error) {
        throw new Error(
          `the selection bar offers no Move to project; ${await bulkBarDiagnostics(page, cloud)}`,
          { cause: error }
        );
      }
      await waitForEarlierOverlaysToUnmount(page, cloud);
      await move.click();
      const pickerOpenedAt = Date.now();

      await expect(
        page.getByRole("button", { exact: true, name: TARGET_PROJECT.name })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      const remove = page.getByRole("button", {
        exact: true,
        name: REMOVE_PROJECT_OPTION,
      });
      try {
        await remove.click({ timeout: MOUNT_TIMEOUT_MS });
      } catch (error) {
        throw new Error(
          `Remove project never settled to be clicked; ${await bulkBarDiagnostics(page, cloud, pickerOpenedAt)}`,
          { cause: error }
        );
      }

      await expect
        .poll(() => cloud.bulkWrites.length, { timeout: MOUNT_TIMEOUT_MS })
        .toBe(1);

      const assign = BULK_ASSIGN_BODY.parse(cloud.bulkWrites[0]?.body);
      expect({ ...assign, sessionIds: [...assign.sessionIds].sort() }).toEqual({
        sessionIds: [LIST_SESSION_ID, SECOND_SESSION_ID].sort(),
        field: AgentSessionBulkAssignField.Project,
        value: null,
      });
      expect(cloud.writes).toEqual([]);
      await expect(
        page.getByText("Project removed from 1 session", { exact: true })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(cell).not.toContainText(FILED_PROJECT.name, {
        timeout: MOUNT_TIMEOUT_MS,
      });
      expect(cloud.unauthorizedCount()).toBe(0);
      expect(pageErrors).toEqual([]);
    }
  );
});

test("ISS-14342 AC-14342-1 Signed in, the bulk bar's Change Priority commits the selected sessions in one batch priority write with the bulk receipt, and PATCHes no session", async () => {
  test.setTimeout(ARM_TIMEOUT_MS);
  await withSignedInSessionsList(
    "iss-13590-bulk-priority",
    {
      [ARTIFACT_BULK_ACTION_BAR_FLAG_KEY]: true,
    },
    async ({ cloud, page, pageErrors, panel }) => {
      const bar = await selectBothSessions(page, panel, cloud);
      const change = bar.getByRole("button", {
        exact: true,
        name: BULK_PRIORITY_ACTION_LABEL,
      });
      try {
        await expect(change).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      } catch (error) {
        throw new Error(
          `the selection bar offers no Change Priority; ${await bulkBarDiagnostics(page, cloud)}`,
          { cause: error }
        );
      }
      await change.click();
      await page
        .getByRole("menuitem", { name: PRIORITY_LABELS[Priority.Urgent] })
        .click();

      await expect
        .poll(() => cloud.batchPriorityWrites.length, {
          timeout: MOUNT_TIMEOUT_MS,
        })
        .toBe(1);

      const write = BATCH_PRIORITY_BODY.parse(
        cloud.batchPriorityWrites[0]?.body
      );
      expect({ ...write, documentIds: [...write.documentIds].sort() }).toEqual({
        kind: BatchPriorityArtifactKind.Session,
        documentIds: [LIST_SESSION_ID, SECOND_SESSION_ID].sort(),
        expectedPriorityById: {
          [LIST_SESSION_ID]: null,
          [SECOND_SESSION_ID]: null,
        },
        priority: Priority.Urgent,
        surface: ArtifactStatusEditSurface.Bulk,
      });

      await expect(bar).toBeHidden({ timeout: MOUNT_TIMEOUT_MS });
      expect(cloud.priorityWrites).toEqual([]);
      expect(cloud.unauthorizedCount()).toBe(0);
      expect(pageErrors).toEqual([]);
    }
  );
});

async function withSignedInSessionsList(
  label: string,
  featureFlags: Record<string, boolean>,
  run: (context: {
    cloud: ReturnType<typeof sessionsListProjectCloudRoutes>;
    page: Page;
    pageErrors: Error[];
    panel: Locator;
    row: Locator;
  }) => Promise<void>
): Promise<void> {
  const cloud = sessionsListProjectCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: cloud.route,
  });
  const dirs = makeSeededSessionsDirs(label);

  try {
    const seedLaunch = await launchAuthenticatedDesktopApp({
      env: { CLAUDE_HOME: dirs.claudeHome, CODEX_HOME: dirs.codexHome },
      userDataDir: dirs.userDataDir,
    });
    try {
      await waitForBranchesSchema(dirs.userDataDir);
      await seedAuthenticatedDesktopSession(seedLaunch.app, dirs.userDataDir);
    } finally {
      await seedLaunch.cleanup();
    }

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedCloudSessionDetailProfile(userDataDir, server.origin, featureFlags);
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: dirs.claudeHome,

        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: dirs.codexHome,
      },
      userDataDir: dirs.userDataDir,
    });

    try {
      const panel = await gotoNavSettled(page, SESSIONS_NAV_ID);

      const row = panel
        .locator('[role="row"]', { hasText: LIST_SESSION_NAME })
        .first();
      await expect(row).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await run({ cloud, page, pageErrors, panel, row });
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

async function revealProjectCell(
  page: Page,
  panel: Locator,
  row: Locator
): Promise<Locator> {
  await panel.getByRole("button", { exact: true, name: "Options" }).click();

  await page
    .getByRole("menuitem", { name: SESSIONS_PROJECTS_COLUMN_LABEL })
    .click();
  await page.keyboard.press("Escape");

  const cell = row.locator(`[data-column-id="${SESSIONS_PROJECTS_COLUMN_ID}"]`);
  await expect(cell).toContainText(FILED_PROJECT.name);
  return cell;
}

async function waitForEarlierOverlaysToUnmount(
  page: Page,
  cloud: ReturnType<typeof sessionsListProjectCloudRoutes>
): Promise<void> {
  try {
    await expect(page.locator(EARLIER_OVERLAY_CONTENT_SELECTOR)).toHaveCount(
      0,
      { timeout: MOUNT_TIMEOUT_MS }
    );
  } catch (error) {
    throw new Error(
      `an earlier menu, tooltip or popover is still mounted before Move to project opens; ${await bulkBarDiagnostics(page, cloud)}`,
      { cause: error }
    );
  }
}

async function selectBothSessions(
  page: Page,
  panel: Locator,
  cloud: ReturnType<typeof sessionsListProjectCloudRoutes>
): Promise<Locator> {
  await panel
    .locator(`[data-grid-row-id="${LIST_SESSION_ID}"]`)
    .click({ position: { x: 2, y: 2 } });
  await panel.locator(`[data-grid-row-id="${SECOND_SESSION_ID}"]`).click({
    modifiers: ["ControlOrMeta"],
    position: { x: 2, y: 2 },
  });
  const bar = page.getByRole("toolbar", {
    name: selectionSentence(2, SESSIONS_NOUN),
  });
  try {
    await expect(bar).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
  } catch (error) {
    throw new Error(
      `no selection bar for two sessions; the panel shows ${JSON.stringify(
        await panel.innerText()
      )}; ${await bulkBarDiagnostics(page, cloud)}`,
      { cause: error }
    );
  }
  return bar;
}

async function bulkBarDiagnostics(
  page: Page,
  cloud: ReturnType<typeof sessionsListProjectCloudRoutes>,

  pickerOpenedAt?: number
): Promise<string> {
  const toolbars = await page.getByRole("toolbar").evaluateAll((nodes) =>
    nodes.map((node) => ({
      name: node.getAttribute("aria-label"),
      text: node.textContent,
    }))
  );
  const online = await page.evaluate(() => navigator.onLine);
  const rows = cloud.servedRows().map((row) => ({
    id: row.id,
    linkedArtifacts: row.linkedArtifacts,
    project: row.project,
  }));
  return `toolbars ${JSON.stringify(toolbars)}; GET /projects served ${cloud.projectsReadCount()} time(s); GET /agent-sessions served ${cloud.listReadCount()} time(s)${listReadsAround(cloud, pickerOpenedAt)}; navigator.onLine ${online}; served rows ${JSON.stringify(rows)}`;
}

function listReadsAround(
  cloud: ReturnType<typeof sessionsListProjectCloudRoutes>,
  pickerOpenedAt: number | undefined
): string {
  if (pickerOpenedAt === undefined) {
    return "";
  }
  const offsets = cloud
    .listReadTimes()
    .map((servedAt) => servedAt - pickerOpenedAt);
  return ` at ${JSON.stringify(offsets)} ms from the picker opening`;
}
