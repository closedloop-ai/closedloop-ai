import { type Artifact, ArtifactType } from "@repo/api/src/types/artifact";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentWithProject } from "@repo/api/src/types/document";
import {
  DocumentStatus,
  DocumentType,
  SnapshotSource,
} from "@repo/api/src/types/document";
import { GitHubPRState } from "@repo/api/src/types/github";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";

export const createMockDocument = (
  overrides?: Partial<DocumentWithProject>
): DocumentWithProject => ({
  id: "artifact-123",
  organizationId: "org-1",
  projectId: null,
  type: DocumentType.Prd,
  title: "Test Artifact",
  slug: "test-artifact",
  fileName: null,
  status: DocumentStatus.Draft,
  priority: Priority.Medium,
  latestVersion: 1,
  createdById: "user-1",
  assigneeId: null,
  assignee: null,
  approverId: null,
  approver: null,
  repositorySnapshot: {
    repositories: [],
    source: SnapshotSource.None,
  },
  templateForType: null,
  sortOrder: null,
  createdAt: new Date("2024-01-15T10:00:00Z"),
  updatedAt: new Date("2024-01-16T10:00:00Z"),
  ...overrides,
});

export const TEST_USER = {
  id: "user-1",
  email: "ada@example.com",
  firstName: "Ada",
  lastName: "Lovelace",
  avatarUrl: null,
} as const;

export const makeArtifact = (
  overrides?: Partial<DocumentWithProject>
): DocumentWithProject =>
  createMockDocument({
    id: "artifact-1",
    projectId: "project-1",
    title: "Test PRD",
    slug: "PRD-1",
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
    ...overrides,
  });

export const makeFeatureArtifact = (
  overrides?: Partial<DocumentWithProject>
): DocumentWithProject =>
  makeArtifact({
    id: "feature-1",
    type: DocumentType.Feature,
    title: "Test Feature",
    slug: "FEAT-1",
    ...overrides,
  });

export const makePlanArtifact = (
  overrides?: Partial<DocumentWithProject>
): DocumentWithProject =>
  makeArtifact({
    id: "artifact-plan-1",
    type: DocumentType.ImplementationPlan,
    title: "Test Plan",
    slug: "PLAN-1",
    ...overrides,
  });

export function makeRawArtifact(
  type: ArtifactType,
  overrides: Partial<Artifact> = {}
): Artifact {
  const status =
    type === ArtifactType.Branch ? GitHubPRState.Open : SESSION_STATUS.ACTIVE;
  return {
    id: "artifact-1",
    organizationId: "org-1",
    projectId: "project-1",
    type,
    subtype: null,
    name: "Artifact",
    slug: null,
    externalUrl: null,
    status,
    priority: null,
    assigneeId: null,
    assignee: null,
    dueDate: null,
    sortOrder: null,
    createdById: null,
    createdAt: new Date("2026-07-14T00:00:00.000Z"),
    updatedAt: new Date("2026-07-14T00:00:00.000Z"),
    ...overrides,
  };
}
