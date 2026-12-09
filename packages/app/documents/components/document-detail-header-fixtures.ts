// gardener-support: test and story data, not shipped
import { Priority } from "@repo/api/src/types/common";
import {
  DocumentStatus,
  DocumentType,
  type DocumentWithProject,
  SnapshotSource,
} from "@repo/api/src/types/document";

const FIXTURE_DATE = new Date("2026-10-01T09:00:00.000Z");

export const DOCUMENT_HEADER_ORG_DOCUMENT = documentFixture({
  id: "doc-7",
  slug: "DOC-7",
  title: "Release notes",
  type: DocumentType.Doc,
  project: null,
});

export const DOCUMENT_HEADER_PROJECT_DOCUMENT = documentFixture({
  id: "prd-12",
  slug: "PRD-12",
  title: "Checkout redesign",
  type: DocumentType.Prd,
  project: {
    id: "p-1",
    name: "Q4 launch",
    teams: [{ id: "t-1", name: "Platform" }],
  },
});

function documentFixture({
  id,
  slug,
  title,
  type,
  project,
}: Pick<DocumentWithProject, "id" | "slug" | "title" | "type" | "project">) {
  return {
    id,
    organizationId: "org-fixture",
    projectId: project?.id ?? null,
    type,
    title,
    slug,
    fileName: null,
    status: DocumentStatus.Draft,
    priority: Priority.Medium,
    latestVersion: 2,
    createdById: "user-fixture",
    assigneeId: null,
    assignee: null,
    approverId: null,
    approver: null,
    repositorySnapshot: { repositories: [], source: SnapshotSource.None },
    templateForType: null,
    sortOrder: null,
    createdAt: FIXTURE_DATE,
    updatedAt: FIXTURE_DATE,
    project,
  } satisfies DocumentWithProject;
}
