import type { IncomingMessage, ServerResponse } from "node:http";
import { priorityLabel } from "@closedloop-ai/design-system/lib/priority-order.ts";
import { expect, test } from "@playwright/test";
import { Priority } from "@repo/api/src/types/common.ts";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label.ts";
import { z } from "zod";
import {
  dragGridRowToGroup,
  INERT_EDGE_OFFSET_PX,
  settledPressPoint,
} from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import {
  projectCloudRoutes,
  projectId,
  projectsPath,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

test("ISS-13479 AC-001 AC-004 AC-005 AC-007 Desktop Project List handle drag uses the permitted priority group", async () => {
  test.setTimeout(180_000);
  const fixture = projectListDragRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("projects-list-drag");
  try {
    await fixture.initialize(server.origin);
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]: true,
          labsNav: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      await mapInactiveLinuxCiWindow(
        app,
        page,
        selectInactiveLinuxCiMapping(
          { platform: process.platform, env: process.env },
          true
        )
      );
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, projectsPath);
      const row = page.locator(`[data-grid-row-id="${projectId}"]`);
      const neighbor = page.locator(`[data-grid-row-id="${secondProjectId}"]`);
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(neighbor).toBeVisible();
      await expect(row).toHaveAttribute("draggable", "false");
      const handle = row.getByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });
      await expect(handle).toHaveCount(0);
      const press = await settledPressPoint(row, INERT_EDGE_OFFSET_PX);
      await page.mouse.click(press.x, press.y);
      await expect(row).toHaveAttribute("aria-selected", "true");
      await expect(neighbor).toHaveAttribute("aria-selected", "false");
      await page.getByRole("button", { exact: true, name: "Group" }).click();
      await page
        .getByRole("combobox", { name: "Primary grouping field" })
        .click();
      await page.getByRole("option", { exact: true, name: "Priority" }).click();
      const highBand = page
        .locator('[role="rowgroup"]')
        .filter({ hasText: priorityLabel(Priority.High) })
        .first();
      await expect(highBand).toBeVisible();
      await expect(handle).toHaveCount(1);
      await expect(row).not.toHaveAttribute("draggable", "true");
      const currentBand = page
        .locator('[role="rowgroup"]')
        .filter({ has: row })
        .first();
      await expect(currentBand).toBeVisible();
      await dragGridRowToGroup(page, row, currentBand, {
        acceptsDrop: false,
        from: handle,
      });
      await expect(
        currentBand.locator(`[data-grid-row-id="${projectId}"]`)
      ).toBeVisible();
      expect(fixture.projectUpdates()).toHaveLength(0);
      await expect(row).toHaveAttribute("aria-selected", "true");

      const sourceBox = await row.boundingBox();
      const targetBox = await highBand.boundingBox();
      const interveningBox = await neighbor.boundingBox();
      if (!(sourceBox && targetBox && interveningBox)) {
        throw new Error("Project row or priority group has no drag geometry");
      }
      expect(sourceBox.y + sourceBox.height / 2).toBeGreaterThan(
        interveningBox.y + interveningBox.height / 2
      );
      expect(targetBox.y + 8).toBeLessThan(
        interveningBox.y + interveningBox.height / 2
      );
      await dragGridRowToGroup(page, row, highBand, {
        from: handle,
        useLocatorDrag: true,
      });

      await expect
        .poll(() => fixture.projectUpdates())
        .toEqual([{ priority: Priority.High }]);
      await expect(
        highBand.locator(`[data-grid-row-id="${projectId}"]`)
      ).toBeVisible();
      await expect(row).toHaveAttribute("aria-selected", "true");
      await expect(neighbor).toHaveAttribute("aria-selected", "false");

      await page.reload();
      await expect(row).toBeVisible({ timeout: 30_000 });
      await expect(
        page
          .locator('[role="rowgroup"]')
          .filter({ hasText: priorityLabel(Priority.High) })
          .first()
          .locator(`[data-grid-row-id="${projectId}"]`)
      ).toBeVisible();
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

const secondProjectId = "01a10c52-ee2a-7191-a067-46eed1548d24";
const projectRowSchema = z
  .object({
    id: z.string(),
    priority: z.enum(Priority).nullable(),
  })
  .passthrough();
const projectListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(projectRowSchema),
});
const projectPriorityUpdateSchema = z
  .object({ priority: z.enum(Priority).nullable() })
  .strict();

function projectListDragRoutes() {
  const base = projectCloudRoutes();
  const projectUpdates: { priority: Priority | null }[] = [];
  let projectRow: z.infer<typeof projectRowSchema> | undefined;

  const route = (request: IncomingMessage, response: ServerResponse) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    const method = request.method ?? "GET";
    if (
      !projectRow ||
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      return base.route(request, response);
    }
    if (method === "PUT" && pathname === `/projects/${projectId}`) {
      const current = projectRow;
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        let body: unknown;
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        } catch {
          response.writeHead(400).end();
          return;
        }
        const parsed = projectPriorityUpdateSchema.safeParse(body);
        if (!parsed.success) {
          response.writeHead(400).end();
          return;
        }
        projectRow = { ...current, priority: parsed.data.priority };
        projectUpdates.push(parsed.data);
        writeApiResult(response, projectRow);
      });
      request.on("error", () => {
        if (!response.writableEnded) {
          response.writeHead(400).end();
        }
      });
      return true;
    }
    if (method === "GET" && pathname === "/projects") {
      writeApiResult(response, [
        projectRow,
        {
          ...projectRow,
          id: secondProjectId,
          name: "Gesture neighbor",
          priority: Priority.High,
        },
      ]);
      return true;
    }
    if (method === "GET" && pathname === `/projects/${projectId}`) {
      writeApiResult(response, projectRow);
      return true;
    }
    return base.route(request, response);
  };

  const initialize = async (origin: string) => {
    const response = await fetch(`${origin}/projects`, {
      headers: { Authorization: `Bearer ${AUTHENTICATED_ACCESS_TOKEN}` },
    });
    if (!response.ok) {
      throw new Error("Project List fixture could not read its base project");
    }
    const data = projectListResponseSchema.parse(await response.json());
    projectRow = data.data.find((row) => row.id === projectId);
    if (!projectRow) {
      throw new Error("Project List fixture has no base project");
    }
  };

  return {
    route,
    initialize,
    projectUpdates: () => projectUpdates,
    unauthorizedCount: base.unauthorizedCount,
  };
}
