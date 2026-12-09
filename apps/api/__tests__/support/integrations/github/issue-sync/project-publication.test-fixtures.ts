import { createHash } from "node:crypto";
import {
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
  gitHubProjectCommandSchema,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import type { GitHubSyncRequest } from "@repo/database";
import { projectItemFieldValueForPublication } from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { beforeEach, type Mock, vi } from "vitest";
import { z } from "zod";

const h: PublicationMocks = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    user: { findFirst: vi.fn() },
    project: { findFirst: vi.fn() },
    gitHubProjectMirror: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
    },
    gitHubIssueMirror: { findFirst: vi.fn() },
    gitHubSyncRequest: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubInstallationRepository: { findFirst: vi.fn(), findMany: vi.fn() },
    $executeRaw: vi.fn(),
    customField: { findFirst: vi.fn() },
    gitHubProjectFieldMirror: {
      findFirst: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
  },
  nativeField: vi.fn(),
  nativeValues: vi.fn(),
  credential: vi.fn(),
  octokit: vi.fn(),
  readProject: vi.fn(),
  readTargets: vi.fn(),
  readFields: vi.fn(),
  memberships: vi.fn(),
  verifyTarget: vi.fn(),
  updateProject: vi.fn(),
  createProject: vi.fn(),
  listProjects: vi.fn(),
  readOwner: vi.fn(),
  addItem: vi.fn(),
  removeItem: vi.fn(),
  readValues: vi.fn(),
  setValue: vi.fn(),
  clearValue: vi.fn(),
  createField: vi.fn(),
  updateField: vi.fn(),
  deleteField: vi.fn(),
  queue: {
    refreshBeforeWrite: vi.fn(),
    enqueue: vi.fn(),
    enqueueLatest: vi.fn(),
    settle: vi.fn(),
    reschedule: vi.fn(),
  },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { DbNull: "DbNull" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@repo/github/issue-projects", async (original) => ({
  ...(await original<object>()),
  readIssueProjectWithProviderResult: h.readProject,
  readIssueProjectCommandTargetsWithProviderResult: h.readTargets,
  readIssueProjectFieldsWithProviderResult: h.readFields,
  updateIssueProjectWithProviderResult: h.updateProject,
  createIssueProjectWithProviderResult: h.createProject,
  listRepositoryIssueProjectsWithProviderResult: h.listProjects,
  readRepositoryProjectOwnerWithProviderResult: h.readOwner,
  addIssueProjectItemWithProviderResult: h.addItem,
  removeIssueProjectItemWithProviderResult: h.removeItem,
  readIssueProjectItemFieldValuesWithProviderResult: h.readValues,
  setIssueProjectFieldValueWithProviderResult: h.setValue,
  clearIssueProjectFieldValueWithProviderResult: h.clearValue,
  createIssueProjectFieldWithProviderResult: h.createField,
  updateIssueProjectFieldWithProviderResult: h.updateField,
  deleteIssueProjectFieldWithProviderResult: h.deleteField,
}));
vi.mock("@repo/github/issues", async (original) => ({
  ...(await original<object>()),
  readIssueProjectMembershipPage: h.memberships,
}));
vi.mock("@/app/integrations/github/issue-sync/publication-target", () => ({
  verifyIssuePublicationTarget: h.verifyTarget,
}));
vi.mock("@repo/github/user-token-auth", () => ({
  getUserTokenOctokit: h.octokit,
}));
vi.mock("@/lib/github/github-user-credential", () => ({
  resolveGitHubUserCredential: h.credential,
}));
vi.mock("@/app/integrations/github/issue-sync/request-queue", () => ({
  githubSyncRequestQueue: h.queue,
}));
vi.mock("@/app/custom-fields/service", () => ({
  customFieldsService: { findById: h.nativeField },
}));
vi.mock(
  "@/app/integrations/github/issue-sync/project-field-mutation-service",
  async (original) => ({
    ...(await original<object>()),
    githubNativeProjectFieldService: { enqueueExistingValues: h.nativeValues },
  })
);

export const org = "01900000-0000-7000-8000-000000000001";
export const actor = "01900000-0000-7000-8000-000000000002";
export const projectId = "01900000-0000-7000-8000-000000000003";
export const repositoryId = "01900000-0000-7000-8000-000000000004";
export const artifactId = "01900000-0000-7000-8000-000000000005";
export const done = { hasNextPage: false, endCursor: null };
export const nativeFields = {
  name: "Native title",
  description: "Description",
  status: ProjectStatus.NotStarted,
};
export function project(title = "Old title") {
  return {
    __typename: "ProjectV2" as const,
    id: "P1",
    title,
    number: 1,
    url: "https://github.com/orgs/closedloop-ai/projects/1",
    closed: false,
    shortDescription: "Description",
    readme: null,
    updatedAt: "2026-12-04T00:00:00Z",
    owner: { id: "O1" },
    fields: {
      nodes: [
        {
          __typename: "ProjectV2Field",
          id: "F1",
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
      ],
      pageInfo: done,
    },
    items: {
      nodes: [
        {
          id: "ITEM1",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "I1" },
        },
      ],
      pageInfo: done,
    },
  };
}
export function mirror() {
  return {
    id: "mirror",
    organizationId: org,
    projectId,
    nodeId: "P1",
    host: "github.com",
    ownerId: "O1",
    url: project().url,
    state: "pending",
    source: {},
    confirmed: { ...nativeFields, name: "Old title" },
    observedAt: new Date(),
  };
}
export function success<T>(value: T) {
  return { status: GitHubProviderResultStatus.Success, value };
}
export function claim(command?: object, progress: object = {}) {
  const parsed = gitHubProjectCommandSchema.safeParse({
    projectId,
    ...command,
  });
  let baseValue:
    | ReturnType<typeof projectItemFieldValueForPublication>
    | undefined;
  if (
    parsed.success &&
    (parsed.data.kind === GitHubProjectCommandKind.SetFieldValue ||
      parsed.data.kind === GitHubProjectCommandKind.ClearFieldValue)
  ) {
    const fieldId = parsed.data.fieldId;
    const values =
      z.object({ values: z.array(z.unknown()).optional() }).parse(progress)
        .values ?? [];
    const current = values.find((value) => {
      const row = z
        .object({ field: z.object({ id: z.string() }) })
        .safeParse(value);
      return row.success && row.data.field.id === fieldId;
    });
    baseValue = projectItemFieldValueForPublication(current);
  }
  return {
    id: "01900000-0000-7000-8000-000000000006",
    organizationId: org,
    actorId: actor,
    subjectKey: `project:${projectId}`,
    operationKey: "operation",
    kind: "publish_project",
    claimGeneration: 3,
    attempts: 2,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
    lastError: null,
    payload: JSON.parse(
      JSON.stringify({
        projectId,
        desired: nativeFields,
        base: { ...nativeFields, name: "Old title" },
        ...(baseValue === undefined ? {} : { baseValue }),
        ...(command ? { command: { projectId, ...command } } : {}),
        progress,
      })
    ),
  } satisfies GitHubSyncRequest;
}
export function inventoryProgress() {
  return { inventory: project() };
}
export function checkpointPayload() {
  return h.db.gitHubSyncRequest.updateMany.mock.calls
    .filter(([input]) => input.data.payload)
    .at(-1)?.[0].data.payload;
}
export function marker(request: GitHubSyncRequest) {
  return `closedloop-${createHash("sha256").update(`${org}:${request.operationKey}`).digest("hex")}`;
}

beforeEach(() => {
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.db.customField.findFirst.mockResolvedValue(null);
  h.nativeField.mockResolvedValue(null);
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({ enabled: true });
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.project.findFirst.mockResolvedValue({
    id: projectId,
    organizationId: org,
    slug: "PRO-1",
    organization: { slug: "closedloop" },
    teams: [{ teamId: "01900000-0000-7000-8000-000000000099" }],
    ...nativeFields,
  });
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
  h.db.gitHubProjectMirror.upsert.mockResolvedValue(mirror());
  h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "owned" });
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubInstallationRepository.findFirst.mockResolvedValue({
    id: repositoryId,
    owner: "closedloop-ai",
    name: "closedloop-ai",
  });
  h.db.gitHubInstallationRepository.findMany.mockResolvedValue([
    { id: repositoryId },
  ]);
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
    id: "issue-mirror",
    nodeId: "I1",
    artifactId,
    repositoryId,
  });
  h.credential.mockResolvedValue({
    ok: true,
    credential: { token: "original-user-token" },
  });
  h.octokit.mockReturnValue({ originalUser: true });
  h.readProject.mockResolvedValue(success(project()));
  h.readFields.mockResolvedValue(success(project()));
  h.verifyTarget.mockResolvedValue(true);
  h.memberships.mockResolvedValue(
    success({ nodes: [{ id: "ITEM1", project: { id: "P1" } }], pageInfo: done })
  );
  h.readTargets.mockImplementation((_client, input) => {
    const source = project();
    const item = source.items.nodes.find((row) => row.id === input.itemId);
    const field = source.fields.nodes.find((row) => row.id === input.fieldId);
    return success({
      project: source,
      ...(input.itemId
        ? { item: item ? { ...item, project: { id: "P1" } } : null }
        : {}),
      ...(input.fieldId
        ? { field: field ? { ...field, project: { id: "P1" } } : null }
        : {}),
    });
  });
  h.updateProject.mockResolvedValue(success(project("Native title")));
  h.listProjects.mockResolvedValue(success({ nodes: [], pageInfo: done }));
  h.readOwner.mockResolvedValue(success({ id: "REPO1", owner: { id: "O1" } }));
  h.createProject.mockImplementation((_client, input) =>
    Promise.resolve(success(project(input.title)))
  );
  h.addItem.mockResolvedValue(success({ id: "ITEM2" }));
  h.removeItem.mockResolvedValue(success({ deletedItemId: "ITEM1" }));
  h.readValues.mockResolvedValue(success({ nodes: [], pageInfo: done }));
  h.setValue.mockResolvedValue(success({ id: "ITEM1" }));
  h.clearValue.mockResolvedValue(success({ id: "ITEM1" }));
  h.createField.mockResolvedValue(
    success({ __typename: "ProjectV2Field", id: "F2" })
  );
  h.updateField.mockResolvedValue(
    success({ __typename: "ProjectV2Field", id: "F1" })
  );
  h.deleteField.mockResolvedValue(
    success({ __typename: "ProjectV2Field", id: "F1" })
  );
});

export { h };

export async function executePublication(request: GitHubSyncRequest) {
  const { githubProjectPublicationService } = await import(
    "@/app/integrations/github/issue-sync/project-publication-service"
  );
  return githubProjectPublicationService.execute(request);
}

type PublicationMocks = {
  db: {
    gitHubIssueSyncConfig: { findFirst: Mock };
    user: { findFirst: Mock };
    project: { findFirst: Mock };
    gitHubProjectMirror: {
      findFirst: Mock;
      updateMany: Mock;
      upsert: Mock;
    };
    gitHubIssueMirror: { findFirst: Mock };
    gitHubSyncRequest: { findFirst: Mock; updateMany: Mock };
    gitHubInstallationRepository: { findFirst: Mock; findMany: Mock };
    $executeRaw: Mock;
    customField: { findFirst: Mock };
    gitHubProjectFieldMirror: {
      findFirst: Mock;
      upsert: Mock;
      updateMany: Mock;
    };
  };
  nativeField: Mock;
  nativeValues: Mock;
  credential: Mock;
  octokit: Mock;
  readProject: Mock;
  readTargets: Mock;
  readFields: Mock;
  memberships: Mock;
  verifyTarget: Mock;
  updateProject: Mock;
  createProject: Mock;
  listProjects: Mock;
  readOwner: Mock;
  addItem: Mock;
  removeItem: Mock;
  readValues: Mock;
  setValue: Mock;
  clearValue: Mock;
  createField: Mock;
  updateField: Mock;
  deleteField: Mock;
  queue: {
    refreshBeforeWrite: Mock;
    enqueue: Mock;
    enqueueLatest: Mock;
    settle: Mock;
    reschedule: Mock;
  };
};
