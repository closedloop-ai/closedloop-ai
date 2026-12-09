import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import {
  type ElectronApplication,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import { Priority } from "@repo/api/src/types/common.ts";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
} from "@repo/api/src/types/document.ts";
import type { DocumentCostsResponse } from "@repo/api/src/types/document-costs.ts";
import type { DocumentListSummary } from "@repo/api/src/types/document-list-summary.ts";
import {
  type PlaceProjectArtifactsRequest,
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
  projectArtifactPlacementValidator,
} from "@repo/api/src/types/project-artifact-placement.ts";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label.ts";
import { answerDocumentsList } from "../../../../e2e/helpers/documents-list-envelope.ts";
import { currentUser } from "../../../../e2e/helpers/mock-users.ts";
import { dragGridRowToGroup } from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { createMockDocument } from "../../../../packages/app/shared/test-fixtures/documents.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  rejectUnauthorized,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  browserViewportWidth,
  setBrowserWindowContentSize,
} from "./helpers/browser-window-size";
import { gotoHash } from "./helpers/desktop-app";
import {
  launchShellSidebarApp,
  seedShellSidebarSession,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const CASES = [
  { label: "Documents", route: "/documents", type: DocumentType.Doc },
  { label: "Issues", route: "/issues", type: DocumentType.Feature },
] as const;

for (const pageCase of CASES) {
  test(`[ISS-14196] Desktop ${pageCase.label} renders nests as a tree and opens the row a drag nests onto`, async () => {
    test.setTimeout(180_000);
    await withNestApp(pageCase, async (page, fixture) => {
      const parent = gridRow(page, PARENT_ID);
      const loose = gridRow(page, LOOSE_ID);
      await expect(parent).toBeVisible({ timeout: 30_000 });
      await expect(loose).toBeVisible();

      await expect(gridRow(page, CHILD_ID)).toHaveCount(0);
      await disclosure(parent, "Expand row").click();
      await expect(gridRow(page, CHILD_ID)).toBeVisible();
      await expect(gridRow(page, CHILD_ID)).toHaveAttribute("aria-level", "2");
      await disclosure(parent, "Collapse row").click();
      await expect(gridRow(page, CHILD_ID)).toHaveCount(0);

      await dragGridRowToGroup(page, loose, parent, {
        from: loose.getByRole("button", {
          name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
        }),
      });

      await expect.poll(() => fixture.placements()).toHaveLength(1);
      expect(fixture.placements()[0]).toMatchObject({
        destinationProjectId: PROJECT_ID,
        kind: ProjectArtifactPlacementKind.Place,
        position: ProjectArtifactPlacementPosition.Inside,
        source: ProjectArtifactPlacementSource.Pointer,
        sourceArtifactIds: [LOOSE_ID],
        targetArtifactId: PARENT_ID,
      });

      await expect(gridRow(page, LOOSE_ID)).toHaveAttribute("aria-level", "2");
      await expect(gridRow(page, CHILD_ID)).toBeVisible();
      await expect(disclosure(parent, "Collapse row")).toBeVisible();
    });
  });

  test(`[ISS-14422] Desktop ${pageCase.label} nests a row from the keyboard`, async () => {
    test.setTimeout(180_000);
    await withNestApp(pageCase, async (page, fixture) => {
      const parent = gridRow(page, PARENT_ID);
      const loose = gridRow(page, LOOSE_ID);
      await expect(parent).toBeVisible({ timeout: 30_000 });
      const handle = loose.getByRole("button", {
        name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
      });
      await handle.focus();
      await expect(handle).toBeFocused();

      await handle.press("Control+ArrowRight");

      await expect.poll(() => fixture.placements()).toHaveLength(1);
      expect(fixture.placements()[0]).toMatchObject({
        destinationProjectId: PROJECT_ID,
        kind: ProjectArtifactPlacementKind.Place,
        position: ProjectArtifactPlacementPosition.Inside,
        source: ProjectArtifactPlacementSource.Keyboard,
        sourceArtifactIds: [LOOSE_ID],
        targetArtifactId: PARENT_ID,
      });
      await expect(gridRow(page, LOOSE_ID)).toHaveAttribute("aria-level", "2");
      await expect(disclosure(parent, "Collapse row")).toBeVisible();
    });
  });
}

test("[ISS-14491] Desktop Issues opens the row menu with right-click and Shift+F10", async () => {
  test.setTimeout(180_000);
  await withNestApp(CASES[1], async (page) => {
    const parent = gridRow(page, PARENT_ID);
    const name = parent
      .getByRole("gridcell")
      .filter({ hasText: "Nest parent" });
    const complete = page.getByRole("menuitem", { name: "Mark complete" });
    await expect(name).toBeVisible({ timeout: 30_000 });

    await name.click({ button: "right" });
    await expect(complete).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(complete).toBeHidden();

    await name.focus();
    await name.press("Shift+F10");
    await expect(complete).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(complete).toBeHidden();
    await expect(name).toBeFocused();
  });
});

test("[ISS-14032] Desktop Issues resizes the flexible Name column", async () => {
  test.setTimeout(180_000);
  await withNestApp(
    CASES[1],
    async (page, _fixture, app) => {
      await setBrowserWindowContentSize(app, { width: 1440, height: 900 });
      await expect.poll(() => browserViewportWidth(page)).toBe(1440);
      const title = gridRow(page, PARENT_ID).getByText(LONG_ISSUE_TITLE, {
        exact: true,
      });
      const priority = page.getByRole("columnheader", {
        name: "Priority",
        exact: true,
      });
      await expect(title).toBeVisible({ timeout: 30_000 });
      await expect(
        gridRow(page, PARENT_ID).getByText("ISS-141961")
      ).toBeVisible();
      const titleWidth = () => measuredWidth(title);
      const priorityWidth = await measuredWidth(priority);
      const initialTitle = await titleWidth();
      expect(
        await title.evaluate((label) => ({
          ellipsis: globalThis.getComputedStyle(label).textOverflow,
          truncated: label.scrollWidth > label.clientWidth,
        }))
      ).toEqual({ ellipsis: "ellipsis", truncated: true });

      await setBrowserWindowContentSize(app, { width: 1680, height: 900 });
      await expect.poll(titleWidth).toBeGreaterThan(initialTitle);
      await expect.poll(() => measuredWidth(priority)).toBe(priorityWidth);

      const expandedTitle = await titleWidth();
      await page
        .getByRole("columnheader", { name: "Name", exact: true })
        .getByRole("button", { name: RESIZE_NAME_COLUMN })
        .press("ArrowLeft");
      await expect.poll(titleWidth).toBeLessThan(expandedTitle);
      await expect.poll(() => measuredWidth(priority)).toBe(priorityWidth);
    },
    {
      parentTitle: LONG_ISSUE_TITLE,
      query: "columns=name,priority",
    }
  );
});

async function withNestApp(
  pageCase: (typeof CASES)[number],
  body: (
    page: Page,
    fixture: ReturnType<typeof createNestRoutes>,
    app: ElectronApplication
  ) => Promise<void>,
  options?: { parentTitle: string; query: string }
) {
  const flags = {
    labsNav: true,
    [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]: true,
  };
  const fixture = createNestRoutes(pageCase.type, options?.parentTitle);
  const server = await startNavigationCloudServer({
    extraRoutes: fixture.route,
    featureFlags: flags,
    staffIdentity: true,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-artifact-nest-")
  );
  try {
    await seedShellSidebarSession(userDataDir);
    const { app, page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags,
      profileId: "artifact-nest",
      profileName: "Artifact Nest E2E",
      userDataDir,
    });
    try {
      await gotoHash(
        page,
        options ? `${pageCase.route}?${options.query}` : pageCase.route
      );
      await body(page, fixture, app);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

const PROJECT_ID = "00000000-0000-4000-8000-000000141960";
const PARENT_ID = "00000000-0000-4000-8000-000000141961";
const CHILD_ID = "00000000-0000-4000-8000-000000141962";
const LOOSE_ID = "00000000-0000-4000-8000-000000141963";
const PLACEMENT_PATH = `/projects/${PROJECT_ID}/artifacts/placement`;

function gridRow(page: Page, id: string): Locator {
  return page.locator(`[data-grid-row-id="${id}"]`);
}

function disclosure(row: Locator, name: string): Locator {
  return row.getByRole("button", { exact: true, name });
}

function createNestRoutes(type: DocumentType, parentTitle = "Nest parent") {
  const now = new Date();
  const isDocument = type === DocumentType.Doc;
  const base = (id: string, slug: string, title: string) =>
    createMockDocument({
      id,
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      createdById: AUTHENTICATED_USER_ID,
      projectId: PROJECT_ID,
      type,
      slug,
      title,
      status: isDocument ? DocumentStatus.Draft : IssueStatus.Backlog,
      priority: Priority.Medium,
      createdAt: now,
      updatedAt: now,
    });
  const prefix = isDocument ? "DOC" : "ISS";
  const parent = base(PARENT_ID, `${prefix}-141961`, parentTitle);
  const child = base(CHILD_ID, `${prefix}-141962`, "Nested child");
  const loose = base(LOOSE_ID, `${prefix}-141963`, "Loose row");
  const parentOf = new Map<string, string>([[CHILD_ID, PARENT_ID]]);
  let projectVersion = "version-1";
  const placements: PlaceProjectArtifactsRequest[] = [];
  const documents = (): DocumentWithProject[] =>
    [parent, child, loose].map((row) => {
      const parentArtifactId = parentOf.get(row.id);
      return {
        ...row,
        viewerCanPlace: true,
        ...(parentArtifactId ? { parentArtifactId } : {}),
      };
    });
  const summary = (): DocumentListSummary => ({
    total: 3,
    producedByAgentSessions: 0,
    updatedInWindow: 3,
    neverEdited: 3,
    windowDays: 7,
    appliedTypes: [type],
    trendlines: {
      startDate: now.toISOString(),
      endDate: now.toISOString(),
      total: ZERO_SERIES,
      producedByAgentSessions: ZERO_SERIES,
      updatedInWindow: ZERO_SERIES,
    },
  });
  const writePlacement = (
    request: IncomingMessage,
    response: ServerResponse
  ) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const parsed = projectArtifactPlacementValidator.parse(
        JSON.parse(Buffer.concat(chunks).toString())
      );
      if (parsed.kind !== ProjectArtifactPlacementKind.Place) {
        response.writeHead(400).end();
        return;
      }
      const targetId = parsed.targetArtifactId;
      if (!targetId) {
        response.writeHead(400).end();
        return;
      }
      placements.push(parsed);
      for (const id of parsed.sourceArtifactIds) {
        parentOf.set(id, targetId);
      }
      projectVersion = "version-2";
      writeApiResult(response, {
        placed: true,
        transactionId: "01a15547-3d84-7691-bade-5b1fb0714196",
        affectedArtifactIds: parsed.sourceArtifactIds,
        affectedProjectIds: [PROJECT_ID],
        projectVersions: { [PROJECT_ID]: projectVersion },
        placement: {
          sourceArtifactIds: parsed.sourceArtifactIds,
          destinationProjectId: parsed.destinationProjectId,
          position: parsed.position,
          targetArtifactId: parsed.targetArtifactId,
        },
        sourceRootMappings: parsed.sourceArtifactIds.map(
          (sourceArtifactId) => ({
            sourceArtifactId,
            rootArtifactId: PARENT_ID,
          })
        ),
        replayed: false,
        undoAvailable: true,
      });
    });
  };
  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    const handled = ROUTED_PATHS.has(url.pathname);
    if (!handled) {
      return routeSupplementalRead(request, response);
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (url.pathname === PLACEMENT_PATH) {
      if (request.method === "POST") {
        writePlacement(request, response);
      } else {
        writeApiResult(response, {
          projectId: PROJECT_ID,
          projectVersion,
          canPlaceArtifacts: true,
        });
      }
      return true;
    }
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return true;
    }
    if (url.pathname === "/documents") {
      writeApiResult(response, answerDocumentsList(url, documents()));
    } else if (url.pathname === "/documents/summary") {
      writeApiResult(response, summary());
    } else if (url.pathname === "/documents/costs") {
      writeApiResult(response, ZERO_COSTS);
    } else {
      response.writeHead(404).end();
    }
    return true;
  };
  return { route, placements: () => placements };
}

const ROUTED_PATHS: ReadonlySet<string> = new Set([
  "/documents",
  "/documents/summary",
  "/documents/costs",
  PLACEMENT_PATH,
  `/projects/${PROJECT_ID}/tree`,
]);

const ZERO_SERIES = Array.from({ length: 14 }, () => 0);
const ZERO_COSTS: DocumentCostsResponse = {
  artifacts: [],
  totalEstimatedCost: 0,
  medianEstimatedCost: 0,
  trendlines: {
    startDate: new Date().toISOString(),
    endDate: new Date().toISOString(),
    totalEstimatedCost: ZERO_SERIES,
    medianEstimatedCost: ZERO_SERIES,
  },
};

function routeSupplementalRead(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  if (request.method !== "GET") {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  const user = currentUser({
    id: AUTHENTICATED_USER_ID,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
  });
  const reads: Record<string, unknown> = Object.create(null);
  Object.assign(reads, {
    "/me": user,
    "/users": [user],
    "/custom-fields": [],
    "/projects": [],
    "/artifacts/favorites": [],
    "/artifacts/collaborators": { results: [] },
    "/artifacts/related-sessions": { results: {} },
  });
  if (!Object.hasOwn(reads, pathname)) {
    return false;
  }
  writeApiResult(response, reads[pathname]);
  return true;
}

function measuredWidth(locator: Locator): Promise<number> {
  return locator.evaluate((element) => element.getBoundingClientRect().width);
}

const LONG_ISSUE_TITLE =
  "A detailed desktop issue title with a reproduction, affected workflows, and acceptance criteria. "
    .repeat(4)
    .trimEnd();
const RESIZE_NAME_COLUMN = /^Resize Name column,/;
