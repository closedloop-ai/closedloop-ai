import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type CountNoun,
  pluralize,
} from "@closedloop-ai/design-system/lib/count-noun.ts";
import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { SESSIONS_NOUN } from "@repo/app/agents/lib/sessions-noun.ts";
import { PROJECT_NOUN } from "@repo/app/projects/lib/project-noun.ts";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label.ts";
import { dragAcrossGridRows } from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  drainedCloudReadReadiness,
  gotoNav,
} from "./helpers/desktop-app";
import {
  mapInactiveLinuxCiWindow,
  selectInactiveLinuxCiMapping,
} from "./helpers/inactive-linux-ci-window";
import {
  project,
  projectCloudRoutes,
  projectsPath,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  type AuthenticatedSessionDetailCloudServerOptions,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";
import {
  cloudStubRow,
  sessionsListStubBodyFor,
} from "./helpers/sessions-list-cloud-stub";

test.describe("ISS-10325 Desktop GridTableV2 row range drag", () => {
  test("Sessions: dragging across rows selects the contiguous run and reaches the bulk toolbar", async () => {
    test.setTimeout(180_000);
    await withSignedInDesktop(
      "iss-10325-sessions-range",
      { extraRoutes: sessionsListRangeRoute },
      async (app, page) => {
        await gotoNav(page, "sessions");
        await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);
        await mapLinuxCiWindow(app, page);
        await dragAndExpectRange(page, SESSIONS_NOUN);
      }
    );
  });

  test("Projects: dragging across rows selects the contiguous run and reaches the bulk toolbar", async () => {
    test.setTimeout(180_000);
    const fixture = projectListRangeRoutes();
    await withSignedInDesktop(
      "iss-10325-projects-range",
      {
        extraRoutes: fixture.route,
        featureFlags: {
          [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]: true,
          labsNav: true,
        },
      },
      async (app, page) => {
        await mapLinuxCiWindow(app, page);
        await page.evaluate((href) => {
          globalThis.location.hash = href;
        }, projectsPath);
        await dragAndExpectRange(page, PROJECT_NOUN);
        await page.screenshot({
          path: test.info().outputPath("projects-range-drag.png"),
        });
        expect(fixture.unauthorizedCount()).toBe(0);
      }
    );
  });
});

const ROW_COUNT = 4;
const DRAG_END_INDEX = 2;
const SEED_TIME_STEP_MS = 60_000;
const extraProjectIds = [
  "01a10c52-ee2a-7191-a067-46eed1548e01",
  "01a10c52-ee2a-7191-a067-46eed1548e02",
  "01a10c52-ee2a-7191-a067-46eed1548e03",
] as const;

function mapLinuxCiWindow(app: ElectronApplication, page: Page) {
  return mapInactiveLinuxCiWindow(
    app,
    page,
    selectInactiveLinuxCiMapping(
      { platform: process.platform, env: process.env },
      true
    )
  );
}

function renderedGridRows(page: Page): Locator {
  return page.locator(
    '[data-grid-row-id]:visible:not([data-grid-row-id^="__grid-chrome__"])'
  );
}

async function dragAndExpectRange(page: Page, noun: CountNoun): Promise<void> {
  const rows = renderedGridRows(page);
  await expect(rows).toHaveCount(ROW_COUNT, { timeout: 30_000 });
  await expect(
    rows
      .nth(0)
      .getByRole("button", { name: MANUAL_REORDER_HANDLE_NAME_PATTERN })
  ).toHaveCount(0);
  await dragAcrossGridRows(page, rows.nth(0), rows.nth(DRAG_END_INDEX));
  for (let index = 0; index <= DRAG_END_INDEX; index++) {
    await expect(rows.nth(index)).toHaveAttribute("aria-selected", "true");
  }
  await expect(rows.nth(DRAG_END_INDEX + 1)).toHaveAttribute(
    "aria-selected",
    "false"
  );
  const selectedCount = DRAG_END_INDEX + 1;
  await expect(
    page.getByRole("toolbar", {
      exact: true,
      name: `${selectedCount} ${pluralize(noun, selectedCount)} selected`,
    })
  ).toBeVisible();
}

function projectListRangeRoutes() {
  const base = projectCloudRoutes();
  const now = Date.now();
  const projectRows = [project.id, ...extraProjectIds].map((id, index) => ({
    ...project,
    id,
    name: `Range drag project ${index + 1}`,
    updatedAt: new Date(now - index * SEED_TIME_STEP_MS).toISOString(),
  }));

  const route = (request: IncomingMessage, response: ServerResponse) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (
      request.method === "GET" &&
      pathname === "/projects" &&
      request.headers.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      writeApiResult(response, projectRows);
      return true;
    }
    return base.route(request, response);
  };

  return { route, unauthorizedCount: base.unauthorizedCount };
}

async function withSignedInDesktop(
  label: string,
  options: {
    extraRoutes: NonNullable<
      AuthenticatedSessionDetailCloudServerOptions["extraRoutes"]
    >;
    featureFlags?: Record<string, boolean>;
  },
  run: (app: ElectronApplication, page: Page) => Promise<void>
): Promise<void> {
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: options.extraRoutes,
  });
  const dirs = makeSeededSessionsDirs(label);
  try {
    const { app, page, pageErrors, cleanup } =
      await launchAuthenticatedDesktopApp({
        sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
        cloudReadReadiness: drainedCloudReadReadiness(),
        beforeLaunch: (profile) =>
          seedCloudSessionDetailProfile(
            profile,
            server.origin,
            options.featureFlags
          ),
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
      await run(app, page);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

function sessionsListRangeRoute(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (
    request.method !== "GET" ||
    url.pathname !== "/agent-sessions" ||
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    return false;
  }
  const now = Date.now();
  const rows = Array.from({ length: ROW_COUNT }, (_unused, index) =>
    cloudStubRow(index, AUTHENTICATED_USER_ID, now)
  );
  writeApiResult(response, sessionsListStubBodyFor(url.searchParams, rows));
  return true;
}
