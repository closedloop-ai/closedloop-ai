import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { priorityLabel } from "@closedloop-ai/design-system/lib/priority-order.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { DISPLAYED_ARTIFACT_STATUS } from "@repo/api/src/types/artifact-status.ts";
import { ARTIFACT_STATUS_DISPLAY_LABELS } from "@repo/api/src/types/artifact-status-display.ts";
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
  LIST_PAGE_CAPABILITY,
  ListPageView,
} from "@repo/api/src/types/list-page-contract.ts";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import { MANUAL_REORDER_HANDLE_NAME_PATTERN } from "@repo/app/shared/lib/manual-reorder-handle-label.ts";
import { z } from "zod";
import { answerDocumentsList } from "../../../../e2e/helpers/documents-list-envelope.ts";
import { currentUser } from "../../../../e2e/helpers/mock-users.ts";
import {
  dragAcrossGridRows,
  dragGridRowToGroup,
} from "../../../../packages/app/shared/__tests__/grid-pointer-e2e.ts";
import { createMockDocument } from "../../../../packages/app/shared/test-fixtures/documents.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  rejectUnauthorized,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { gotoHash } from "./helpers/desktop-app";
import {
  launchShellSidebarApp,
  seedShellSidebarSession,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const CASES = [
  {
    label: "Documents",
    route: "/documents",
    type: DocumentType.Doc,
  },
  {
    label: "Issues",
    route: "/issues",
    type: DocumentType.Feature,
  },
] as const;

for (const pageCase of CASES) {
  test(`ISS-13479 AC-001 AC-003 AC-004 AC-005 AC-007 Desktop ${pageCase.label} handle drag moves to a permitted group and plain drag selects a range`, async () => {
    test.setTimeout(180_000);
    const isDocument = pageCase.type === DocumentType.Doc;
    const groupField = isDocument ? "Status" : "Priority";
    const sourceBandLabel = isDocument
      ? ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InReview]
      : priorityLabel(Priority.High);
    const targetBandLabel = isDocument
      ? ARTIFACT_STATUS_DISPLAY_LABELS[DISPLAYED_ARTIFACT_STATUS.InProgress]
      : priorityLabel(Priority.Low);
    const flags = {
      labsNav: true,
      [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY]: true,
    };
    const fixture = createArtifactDragRoutes(pageCase.type);
    const server = await startNavigationCloudServer({
      extraRoutes: fixture.route,
      featureFlags: flags,
      staffIdentity: true,
    });
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-artifact-drag-")
    );
    try {
      await seedShellSidebarSession(userDataDir);
      const { page, pageErrors, cleanup } = await launchShellSidebarApp({
        apiOrigin: server.origin,
        flags,
        profileId: "artifact-drag",
        profileName: "Artifact Drag E2E",
        userDataDir,
      });
      try {
        await gotoHash(page, pageCase.route);
        const source = page.locator(`[data-grid-row-id="${SOURCE_ID}"]`);
        const neighbor = page.locator(`[data-grid-row-id="${NEIGHBOR_ID}"]`);
        await expect(source).toBeVisible({ timeout: 30_000 });
        await expect(neighbor).toBeVisible();
        await expect(source).toHaveAttribute("draggable", "false");
        await source.locator("[data-row-selection-surface]").click();
        await expect(source).toHaveAttribute("aria-selected", "true");
        await expect(neighbor).not.toHaveAttribute("aria-selected", "true");
        await page.getByRole("button", { exact: true, name: "Group" }).click();
        await page
          .getByRole("combobox", { name: "Primary grouping field" })
          .click();
        await page
          .getByRole("option", { exact: true, name: groupField })
          .click();
        const targetBand = groupBand(page, targetBandLabel);
        const sourceBand = groupBand(page, sourceBandLabel);
        await expect(targetBand).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(
          page.getByRole("combobox", { name: "Primary grouping field" })
        ).toBeHidden();
        const sourceHandle = source.getByRole("button", {
          name: MANUAL_REORDER_HANDLE_NAME_PATTERN,
        });
        await expect(sourceHandle).toHaveCount(1);
        await expect(source).not.toHaveAttribute("draggable", "true");
        await dragAcrossGridRows(
          page,
          source.locator("[data-row-selection-surface]"),
          neighbor.locator("[data-row-selection-surface]")
        );
        await expect(source).toHaveAttribute("aria-selected", "true");
        await expect(neighbor).toHaveAttribute("aria-selected", "true");
        expect(fixture.updates()).toHaveLength(0);
        await source.locator("[data-row-selection-surface]").click();
        await expect(neighbor).not.toHaveAttribute("aria-selected", "true");
        await dragGridRowToGroup(page, source, page.locator("header").first(), {
          acceptsDrop: false,
          from: sourceHandle,
        });
        await expect(
          sourceBand.locator(`[data-grid-row-id="${SOURCE_ID}"]`)
        ).toBeVisible();
        expect(fixture.updates()).toHaveLength(0);
        await source.locator("[data-row-selection-surface]").click();
        await expect(source).toHaveAttribute("aria-selected", "true");
        const sourceBox = await source.boundingBox();
        const targetBox = await targetBand.boundingBox();
        if (!(sourceBox && targetBox)) {
          throw new Error(
            "Desktop artifact drag has no row or target geometry"
          );
        }
        await dragGridRowToGroup(page, source, targetBand, {
          from: sourceHandle,
        });

        await expect
          .poll(() => fixture.updates())
          .toEqual(
            isDocument
              ? [{ status: DocumentStatus.Draft }]
              : [{ priority: Priority.Low }]
          );
        await expect(
          targetBand.locator(`[data-grid-row-id="${SOURCE_ID}"]`)
        ).toBeVisible();
        await expect(neighbor).not.toHaveAttribute("aria-selected", "true");
        await targetBand
          .locator(`[data-grid-row-id="${SOURCE_ID}"]`)
          .locator("[data-row-selection-surface]")
          .click();
        await expect(
          targetBand.locator(`[data-grid-row-id="${SOURCE_ID}"]`)
        ).toHaveAttribute("aria-selected", "true");

        await page.reload();
        await gotoHash(page, pageCase.route);
        await expect(source).toBeVisible({ timeout: 30_000 });
        if (!(await groupBand(page, targetBandLabel).isVisible())) {
          await page
            .getByRole("button", { exact: true, name: "Group" })
            .click();
          await page
            .getByRole("combobox", { name: "Primary grouping field" })
            .click();
          await page
            .getByRole("option", { exact: true, name: groupField })
            .click();
        }
        await expect(
          groupBand(page, targetBandLabel).locator(
            `[data-grid-row-id="${SOURCE_ID}"]`
          )
        ).toBeVisible();
        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      await closeServer(server.server);
      fs.rmSync(userDataDir, { force: true, recursive: true });
    }
  });
}

const SOURCE_ID = "00000000-0000-4000-8000-000000013479";
const NEIGHBOR_ID = "00000000-0000-4000-8000-000000013480";
const priorityUpdateSchema = z
  .object({ priority: z.enum(Priority) })
  .passthrough();
const statusUpdateSchema = z
  .object({ status: z.enum(DocumentStatus) })
  .passthrough();

function createArtifactDragRoutes(type: DocumentType) {
  const now = new Date();
  const source = createMockDocument({
    id: SOURCE_ID,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    createdById: AUTHENTICATED_USER_ID,
    type,
    slug: type === DocumentType.Doc ? "DOC-13479" : "ISS-13479",
    title: "Gesture source",
    status:
      type === DocumentType.Doc ? DocumentStatus.InReview : IssueStatus.Backlog,
    priority: type === DocumentType.Doc ? Priority.Low : Priority.High,
    createdAt: now,
    updatedAt: now,
  });
  const neighbor = createMockDocument({
    ...source,
    id: NEIGHBOR_ID,
    slug: type === DocumentType.Doc ? "DOC-13480" : "ISS-13480",
    title: "Gesture neighbor",
    status:
      type === DocumentType.Doc ? DocumentStatus.Draft : IssueStatus.Backlog,
    priority: type === DocumentType.Doc ? Priority.High : Priority.Low,
  });
  let sourcePriority: Priority =
    type === DocumentType.Doc ? Priority.Low : Priority.High;
  let sourceStatus: DocumentStatus = DocumentStatus.InReview;
  const updates: ({ priority: Priority } | { status: DocumentStatus })[] = [];
  const documents = (): DocumentWithProject[] => [
    {
      ...source,
      priority: sourcePriority,
      status: type === DocumentType.Doc ? sourceStatus : source.status,
    },
    neighbor,
  ];
  const groupKeyFor = (row: DocumentWithProject): string => {
    if (type === DocumentType.Doc) {
      return row.status === DocumentStatus.InReview
        ? DISPLAYED_ARTIFACT_STATUS.InReview
        : DISPLAYED_ARTIFACT_STATUS.InProgress;
    }
    if (row.priority === null) {
      throw new Error("Issue drag fixture lacks priority");
    }
    return row.priority;
  };
  const summary = (): DocumentListSummary => ({
    total: 2,
    producedByAgentSessions: 0,
    updatedInWindow: 2,
    neverEdited: 2,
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
  const route = (
    request: IncomingMessage,
    response: ServerResponse
  ): boolean => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (
      url.pathname !== "/documents" &&
      url.pathname !== "/documents/summary" &&
      url.pathname !== "/documents/costs" &&
      url.pathname !== `/documents/${SOURCE_ID}`
    ) {
      return routeSupplementalRead(request, response);
    }
    if (
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      rejectUnauthorized(response);
      return true;
    }
    if (
      request.method === "PUT" &&
      url.pathname === `/documents/${SOURCE_ID}`
    ) {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        const body: unknown = JSON.parse(Buffer.concat(chunks).toString());
        if (type === DocumentType.Doc) {
          const parsed = statusUpdateSchema.safeParse(body);
          if (!parsed.success) {
            response.writeHead(400).end();
            return;
          }
          sourceStatus = parsed.data.status;
          updates.push({ status: sourceStatus });
        } else {
          const parsed = priorityUpdateSchema.safeParse(body);
          if (!parsed.success) {
            response.writeHead(400).end();
            return;
          }
          sourcePriority = parsed.data.priority;
          updates.push({ priority: sourcePriority });
        }
        writeApiResult(response, documents()[0]);
      });
      return true;
    }
    if (request.method !== "GET") {
      response.writeHead(405).end();
      return true;
    }
    if (url.pathname === "/documents") {
      if (url.searchParams.get("view") === ListPageView.Groups) {
        writeApiResult(response, {
          groups: (type === DocumentType.Doc
            ? [
                DISPLAYED_ARTIFACT_STATUS.InReview,
                DISPLAYED_ARTIFACT_STATUS.InProgress,
              ]
            : [Priority.High, Priority.Low]
          ).map((key) => ({
            key,
            count: documents().filter((row) => groupKeyFor(row) === key).length,
          })),
          total: documents().length,
          pageInfo: {
            capability: LIST_PAGE_CAPABILITY,
            limit: z.coerce
              .number()
              .int()
              .positive()
              .parse(url.searchParams.get("limit")),
            now: now.toISOString(),
          },
        });
        return true;
      }
      const groupKey = url.searchParams.get("groupKey");
      const rows =
        groupKey === null
          ? documents()
          : documents().filter((row) => groupKeyFor(row) === groupKey);
      writeApiResult(response, answerDocumentsList(url, rows));
      return true;
    }
    if (url.pathname === "/documents/summary") {
      writeApiResult(response, summary());
      return true;
    }
    if (url.pathname === "/documents/costs") {
      writeApiResult(response, ZERO_COSTS);
      return true;
    }
    if (url.pathname === `/documents/${SOURCE_ID}`) {
      writeApiResult(response, documents()[0]);
      return true;
    }
    response.writeHead(404).end();
    return true;
  };
  return { route, updates: () => updates };
}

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

function groupBand(page: Page, label: string): Locator {
  return page.locator('[role="rowgroup"]').filter({ hasText: label }).first();
}
