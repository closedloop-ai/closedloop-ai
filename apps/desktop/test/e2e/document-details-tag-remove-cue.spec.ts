import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  IssueStatus,
  SnapshotSource,
} from "@repo/api/src/types/document.ts";
import {
  type Tag,
  TagColor,
  type TagSummary,
} from "@repo/api/src/types/tag.ts";
import { DetailsFieldId } from "@repo/app/shared/components/generic-artifact-surface/preview/details-design/details-design-model.ts";
import { BULK_REMOVE_TAG_ACTION_LABEL } from "@repo/app/tags/lib/bulk-tag-labels.ts";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { gotoHash } from "./helpers/desktop-app";
import { routeEditorPrerequisites } from "./helpers/document-editor-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

const NOW = new Date().toISOString();
const DOCUMENTS: DocumentWithProject[] = [
  taggedDocument({
    id: "14003000-0000-4000-8000-000000000001",
    slug: "DOC-14003",
    status: DocumentStatus.Draft,
    title: "Tag remove cue document",
    type: DocumentType.Doc,
  }),
  taggedDocument({
    id: "14003000-0000-4000-8000-000000000002",
    slug: "ISS-14003",
    status: IssueStatus.Todo,
    title: "Tag remove cue issue",
    type: DocumentType.Feature,
  }),
];

const REMOVED_TAG: TagSummary = {
  color: TagColor.Blue,
  id: "tag-iss-14003-removed",
  name: "Backend",
};
const KEPT_TAG: TagSummary = {
  color: TagColor.Green,
  id: "tag-iss-14003-kept",
  name: "Frontend",
};

const ORG_TAGS: Tag[] = [REMOVED_TAG, KEPT_TAG].map((tag) => ({
  ...tag,
  createdAt: new Date(NOW),
  createdById: AUTHENTICATED_USER_ID,
  organizationId: AUTHENTICATED_ORGANIZATION_ID,
  updatedAt: new Date(NOW),
}));

type Removal = { entityId: string | null; tagId: string | null };

test("removes an applied tag from its X row on Document and Issue Details", async () => {
  test.setTimeout(180_000);
  const applied = new Map(
    DOCUMENTS.map((document) => [document.id, [REMOVED_TAG, KEPT_TAG]])
  );
  const removals: Removal[] = [];
  const server = await startNavigationCloudServer({
    featureFlags: {},
    extraRoutes: (request, response) =>
      routeTaggedDocuments(request, response, applied, removals),
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-tag-remove-cue-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: {},
      profileId: "tag-remove-cue",
      profileName: "Tag remove cue E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      for (const document of DOCUMENTS) {
        await gotoHash(page, `/documents/${document.slug}`);
        await openDetailsTab(page);
        await editTagsTrigger(page, document).click();
        const row = page.getByRole("dialog").getByRole("button", {
          exact: true,
          name: REMOVED_TAG.name,
        });
        await expect(row).toHaveAttribute("aria-pressed", "true");
        await expect(row).toHaveAccessibleDescription(
          BULK_REMOVE_TAG_ACTION_LABEL
        );
        await expect(row.locator(".lucide-x")).toHaveCount(1);
        await expect(row.locator(".lucide-check")).toHaveCount(0);

        await row.click();
        await expect
          .poll(() =>
            removals.filter((removal) => removal.entityId === document.id)
          )
          .toEqual([{ entityId: document.id, tagId: REMOVED_TAG.id }]);
        await expect(row).toHaveAttribute("aria-pressed", "false");

        await page.reload();
        await openDetailsTab(page);
        const trigger = editTagsTrigger(page, document);
        await expect(trigger).toContainText(KEPT_TAG.name);
        await expect(trigger).not.toContainText(REMOVED_TAG.name);
      }
      expect(removals).toHaveLength(DOCUMENTS.length);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

function taggedDocument(
  fields: Pick<DocumentWithProject, "id" | "slug" | "status" | "title" | "type">
): DocumentWithProject {
  return {
    ...fields,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    projectId: null,
    fileName: null,
    priority: null,
    latestVersion: 1,
    createdById: AUTHENTICATED_USER_ID,
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: { source: SnapshotSource.None, repositories: [] },
    templateForType: null,
    sortOrder: null,
    createdAt: new Date(NOW),
    updatedAt: new Date(NOW),
  };
}

async function openDetailsTab(page: Page): Promise<void> {
  const tab = page.getByRole("tab", { exact: true, name: "Details" });
  await tab.click({ timeout: 30_000 });
  await expect(tab).toHaveAttribute("aria-selected", "true");
}

function editTagsTrigger(page: Page, document: DocumentWithProject) {
  return page
    .locator(`[data-details-field="${DetailsFieldId.Tags}"]`)
    .getByRole("button", { name: `Edit tags for ${document.title}` });
}

function routeTaggedDocuments(
  request: IncomingMessage,
  response: ServerResponse,
  applied: Map<string, TagSummary[]>,
  removals: Removal[]
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (routeEditorPrerequisites(request, response)) {
    return true;
  }
  if (request.method === "DELETE" && url.pathname === "/entity-tags") {
    const entityId = url.searchParams.get("entityId");
    const tagId = url.searchParams.get("tagId");
    removals.push({ entityId, tagId });
    const tags = entityId === null ? undefined : applied.get(entityId);
    if (entityId !== null && tags) {
      applied.set(
        entityId,
        tags.filter((tag) => tag.id !== tagId)
      );
    }
    writeApiResult(response, {});
    return true;
  }
  if (request.method !== "GET") {
    return false;
  }
  if (url.pathname === "/tags") {
    writeApiResult(response, ORG_TAGS);
    return true;
  }
  const document = DOCUMENTS.find(
    (entry) => url.pathname === `/documents/by-slug/${entry.slug}`
  );
  if (document) {
    writeApiResult(response, {
      ...document,
      tags: applied.get(document.id) ?? [],
      version: {
        id: `version-${document.id}`,
        documentId: document.id,
        version: 1,
        content: "",
        createdAt: NOW,
        createdById: AUTHENTICATED_USER_ID,
      },
      latestVersionContent: "",
    });
    return true;
  }
  if (url.pathname === "/artifacts/collaborators") {
    writeApiResult(response, { results: [] });
    return true;
  }
  if (
    url.pathname === "/users" ||
    url.pathname === "/projects" ||
    url.pathname === "/artifact-links/resolved"
  ) {
    writeApiResult(response, []);
    return true;
  }
  return false;
}
