import type { IncomingMessage, ServerResponse } from "node:http";
import {
  type DocumentDetail,
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document.ts";
import {
  DOCUMENT_COMMENTS_SWITCH_PATH,
  type DocumentCommentsSwitchResponse,
} from "@repo/api/src/types/document-comments-switch.ts";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

export function editorUser(organizationId = AUTHENTICATED_ORGANIZATION_ID) {
  return {
    id: AUTHENTICATED_USER_ID,
    organizationId,
    email: "ada@closedloop.ai",
    firstName: "Ada",
    lastName: "Lovelace",
    avatarUrl: null,
    active: true,
  };
}

export type EditorDocument = {
  readonly id: string;
  readonly organizationId: string;
  readonly slug: string;
  readonly title: string;
};

export function routeEditorPrerequisites(
  request: IncomingMessage,
  response: ServerResponse,
  organizationId = AUTHENTICATED_ORGANIZATION_ID
): boolean {
  if (request.method !== "GET") {
    return false;
  }
  const { pathname } = new URL(request.url ?? "/", "http://127.0.0.1");
  const user = editorUser(organizationId);
  switch (pathname) {
    case "/desktop/identity":
      writeApiResult(response, {
        userId: user.id,
        organizationId: user.organizationId,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        organizationName: "Closedloop",
        organizationSlug: "closedloop-ai",
      });
      return true;
    case "/me":
      writeApiResult(response, user);
      return true;
    case DOCUMENT_COMMENTS_SWITCH_PATH:
      writeApiResult(response, UNIFIED_SWITCH_RESPONSE);
      return true;
    default:
      return false;
  }
}

export function editorDocumentResponse(
  document: EditorDocument
): DocumentDetail {
  const now = new Date();
  return {
    id: document.id,
    organizationId: document.organizationId,
    projectId: null,
    type: DocumentType.Doc,
    title: document.title,
    slug: document.slug,
    fileName: null,
    status: DocumentStatus.Draft,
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
    createdAt: now,
    updatedAt: now,
    version: {
      id: `version-${document.id}`,
      documentId: document.id,
      version: 1,
      content: "",
      createdAt: now,
      createdById: AUTHENTICATED_USER_ID,
    },
    latestVersionContent: "",
  };
}

const UNIFIED_SWITCH_RESPONSE: DocumentCommentsSwitchResponse = {
  unified: true,
};
