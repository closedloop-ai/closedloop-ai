import type { IncomingMessage, ServerResponse } from "node:http";
import { DATE_PICKER_CLEAR_LABEL } from "@closedloop-ai/design-system/components/ui/date-picker-popover.tsx";
import { expect, test } from "@playwright/test";
import { PROJECT_SUMMARY_COLUMN_LABELS } from "@repo/app/projects/lib/project-summary-columns.ts";
import { z } from "zod";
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

const DUE_DATE = PROJECT_SUMMARY_COLUMN_LABELS.dueDate;
const SET_DUE_DATE_TRIGGER = new RegExp(`^${DUE_DATE}: `);
const SEEDED_TARGET_DATE = "2026-11-24T12:00:00.000Z";

test("ISS-14420 Desktop Projects Due Date clear sends null and survives a reload", async () => {
  test.setTimeout(180_000);
  const fixture = projectDueDateRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("project-due-date-clear");
  try {
    await fixture.initialize(server.origin);
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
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
      const setTrigger = row.getByRole("button", {
        name: SET_DUE_DATE_TRIGGER,
      });
      await expect(setTrigger).toBeVisible({ timeout: 30_000 });

      await setTrigger.click();
      await page.getByRole("button", { name: DATE_PICKER_CLEAR_LABEL }).click();

      await expect
        .poll(() => fixture.projectUpdates())
        .toEqual([{ targetDate: null }]);

      await page.reload();
      await expect(
        row.getByRole("button", { exact: true, name: DUE_DATE })
      ).toBeVisible({ timeout: 30_000 });
      await expect(setTrigger).toHaveCount(0);
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

const projectRowSchema = z
  .object({ id: z.string(), targetDate: z.string().nullable() })
  .passthrough();
const projectListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(projectRowSchema),
});
const projectTargetDateUpdateSchema = z
  .object({ targetDate: z.string().nullable() })
  .strict();

function projectDueDateRoutes() {
  const base = projectCloudRoutes();
  const projectUpdates: z.infer<typeof projectTargetDateUpdateSchema>[] = [];
  let projectRow: z.infer<typeof projectRowSchema> | undefined;

  const writeUpdate = (
    request: IncomingMessage,
    response: ServerResponse,
    current: z.infer<typeof projectRowSchema>
  ) => {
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
      const parsed = projectTargetDateUpdateSchema.safeParse(body);
      if (!parsed.success) {
        response.writeHead(400).end();
        return;
      }
      projectRow = { ...current, targetDate: parsed.data.targetDate };
      projectUpdates.push(parsed.data);
      writeApiResult(response, projectRow);
    });
    request.on("error", () => {
      if (!response.writableEnded) {
        response.writeHead(400).end();
      }
    });
  };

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
      writeUpdate(request, response, projectRow);
      return true;
    }
    if (method === "GET" && pathname === "/projects") {
      writeApiResult(response, [projectRow]);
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
      throw new Error("Due Date fixture could not read its base project");
    }
    const data = projectListResponseSchema.parse(await response.json());
    const base = data.data.find((row) => row.id === projectId);
    if (!base) {
      throw new Error("Due Date fixture has no base project");
    }
    projectRow = { ...base, targetDate: SEEDED_TARGET_DATE };
  };

  return {
    route,
    initialize,
    projectUpdates: () => projectUpdates,
    unauthorizedCount: base.unauthorizedCount,
  };
}
