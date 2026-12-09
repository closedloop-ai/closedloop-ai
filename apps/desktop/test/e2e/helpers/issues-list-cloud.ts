import type { IncomingMessage, ServerResponse } from "node:http";
import type { Page } from "@playwright/test";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag.ts";
import type {
  DocumentDetail,
  DocumentWithProject,
} from "@repo/api/src/types/document";
import { answerDocumentsList } from "../../../../../e2e/helpers/documents-list-envelope.ts";
import { Priority } from "../../../../../packages/loops-api/src/common.ts";
import {
  DocumentType,
  IssueStatus,
  SnapshotSource,
} from "../../../../../packages/loops-api/src/document.ts";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

export const FLAGS = {
  labsNav: true,
  [CONTINUOUS_SCROLL_LISTS_FLAG_KEY]: false,
};
export const CONTENT_SIZE = { height: 760, width: 1280 };
export const ISSUE_COUNT = 30;
export const RECENT_ISSUE_COUNT = 3;
const RECENT_AT = new Date();
const OLD_AT = new Date("2020-01-01T00:00:00Z");
export const ISSUES: DocumentWithProject[] = Array.from(
  { length: ISSUE_COUNT },
  (_, index) => ({
    id: `13981000-0000-4000-8000-${String(index + 1).padStart(12, "0")}`,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    createdById: AUTHENTICATED_USER_ID,
    slug: `ISS-${index + 1}`,
    title: `Anchored footer issue ${String(index + 1).padStart(2, "0")}`,
    type: DocumentType.Feature,
    projectId: null,
    project: null,
    status: IssueStatus.Backlog,
    priority: Priority.Medium,
    createdAt: OLD_AT,
    updatedAt: index < RECENT_ISSUE_COUNT ? RECENT_AT : OLD_AT,
    approver: null,
    approverId: null,
    assignee: null,
    assigneeId: null,
    fileName: null,
    latestVersion: 1,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    sortOrder: null,
    tags: [],
    templateForType: null,
  })
);

export function routeIssues(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/desktop/identity") {
    writeApiResult(response, {
      userId: AUTHENTICATED_USER_ID,
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      email: "ada@closedloop.ai",
      firstName: "Ada",
      lastName: "Lovelace",
      organizationName: "Closedloop",
      organizationSlug: "closedloop-ai",
    });
    return true;
  }
  if (url.pathname === "/documents") {
    const recencyDays = Number(url.searchParams.get("recencyDays"));
    const rows = recencyDays
      ? ISSUES.filter(
          (issue) =>
            issue.updatedAt.getTime() >= Date.now() - recencyDays * 86_400_000
        )
      : ISSUES;
    writeApiResult(response, answerDocumentsList(url, rows));
    return true;
  }
  const issue = ISSUES.find(
    (entry) => url.pathname === `/documents/by-slug/${entry.slug}`
  );
  if (issue) {
    writeApiResult(response, issueDetail(issue));
    return true;
  }
  if (
    url.pathname === "/users" ||
    url.pathname === "/projects" ||
    url.pathname === "/custom-fields" ||
    url.pathname === "/artifacts/favorites"
  ) {
    writeApiResult(response, []);
    return true;
  }
  if (url.pathname === "/artifacts/collaborators") {
    writeApiResult(response, { results: [] });
    return true;
  }
  return false;
}

export function activeIssuesPanel(page: Page) {
  return page.locator(
    '[data-nav-panel="issues"][data-nav-panel-state="active"]'
  );
}

export function range(start: number, end: number, total: number): RegExp {
  return new RegExp(`^${start}–${end} of ${total}\\b`);
}

function issueDetail(issue: DocumentWithProject): DocumentDetail {
  return {
    ...issue,
    version: {
      id: `version-${issue.id}`,
      documentId: issue.id,
      version: issue.latestVersion,
      content: "",
      createdAt: issue.createdAt,
      createdById: AUTHENTICATED_USER_ID,
    },
    latestVersionContent: "",
  };
}
