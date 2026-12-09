import { ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus, DocumentType } from "@repo/api/src/types/document";
import { describe, expect, test } from "vitest";
import type {
  ArtifactWithDocumentDetail,
  RawDocumentWithContext,
} from "@/app/documents/document-utils";
import {
  toDocument,
  toDocumentWithProject,
} from "@/app/documents/document-utils";
import { documentProjection } from "@/app/search/search-index-service";

const CREATED_AT = new Date("2026-02-01T00:00:00.000Z");
const UPDATED_AT = new Date("2026-02-02T00:00:00.000Z");

describe("artifact priority serializes identically at every endpoint", () => {
  test("an artifact with NO priority reports unset everywhere", () => {
    const artifact = buildArtifact(null);

    const detail = toDocument(artifact);
    const listRow = toDocumentWithProject(artifact as RawDocumentWithContext);
    const searchRow = documentProjection({
      id: detail.id,
      organizationId: detail.organizationId,
      title: detail.title,
      slug: detail.slug,
      entitySubtype: detail.type,
      body: null,
      projectId: detail.projectId,
      assigneeId: detail.assigneeId,
      status: detail.status,
      priority: detail.priority,
      updatedAt: detail.updatedAt,
    });

    expect({
      detail: detail.priority,
      listRow: listRow.priority,
      searchRow: searchRow.priority,
    }).toEqual({ detail: null, listRow: null, searchRow: null });
  });

  test("an artifact WITH a priority reports that priority everywhere", () => {
    const artifact = buildArtifact(Priority.Urgent);

    const detail = toDocument(artifact);
    const listRow = toDocumentWithProject(artifact as RawDocumentWithContext);
    const searchRow = documentProjection({
      id: detail.id,
      organizationId: detail.organizationId,
      title: detail.title,
      slug: detail.slug,
      entitySubtype: detail.type,
      body: null,
      projectId: detail.projectId,
      assigneeId: detail.assigneeId,
      status: detail.status,
      priority: detail.priority,
      updatedAt: detail.updatedAt,
    });

    expect({
      detail: detail.priority,
      listRow: listRow.priority,
      searchRow: searchRow.priority,
    }).toEqual({
      detail: Priority.Urgent,
      listRow: Priority.Urgent,
      searchRow: Priority.Urgent,
    });
  });

  test("the unset artifact is not MEDIUM on any endpoint", () => {
    const detail = toDocument(buildArtifact(null));
    const listRow = toDocumentWithProject(
      buildArtifact(null) as RawDocumentWithContext
    );

    expect(detail.priority).not.toBe(Priority.Medium);
    expect(listRow.priority).not.toBe(Priority.Medium);
    expect(Object.hasOwn(detail, "priority")).toBe(true);
  });
});

function buildArtifact(
  priority: Priority | null
): ArtifactWithDocumentDetail & { project: null; tagArtifacts: [] } {
  return {
    id: "artifact-9665",
    organizationId: "org-1",
    projectId: "project-1",
    type: ArtifactType.Document,
    subtype: DocumentType.Feature,
    name: "An artifact nobody prioritized",
    slug: "FEA-9665",
    assigneeId: null,
    status: DocumentStatus.Draft,
    priority,
    dueDate: null,
    externalUrl: null,
    sortOrder: null,
    createdAt: CREATED_AT,
    createdById: "user-1",
    updatedAt: UPDATED_AT,
    assignee: null,
    createdBy: null,
    project: null,
    tagArtifacts: [],
    document: {
      artifactId: "artifact-9665",
      fileName: null,
      approverId: null,
      templateForType: null,
      latestVersion: 1,
      repositorySnapshot: { repositories: [], source: "none" },
      approver: null,
    },
  } as unknown as ArtifactWithDocumentDetail & {
    project: null;
    tagArtifacts: [];
  };
}
