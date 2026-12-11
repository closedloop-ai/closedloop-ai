import {
  CustomFieldOptionColor,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
} from "@repo/api/src/types/github-issue-sync";
import {
  type GitHubProjectMirror,
  type GitHubSyncRequest,
  Prisma,
} from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubSyncRequest: { updateMany: vi.fn() },
    user: { findFirst: vi.fn() },
    customField: { findFirst: vi.fn() },
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubProjectFieldMirror: {
      findFirst: vi.fn(),
      updateMany: vi.fn(),
      upsert: vi.fn(),
    },
    gitHubInstallationRepository: { findMany: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    $executeRaw: vi.fn(),
  },
  field: vi.fn(),
  values: vi.fn(),
  queue: { enqueue: vi.fn(), enqueueLatest: vi.fn(), settle: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { DbNull: null, JsonNull: null },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/app/custom-fields/service", () => ({
  customFieldsService: { findById: h.field },
}));
vi.mock("@/app/custom-fields/enum-options-service", () => ({
  ENUM_OPTION_UPDATE_TX_OPTIONS: {},
  enumOptionsService: {},
}));
vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: {},
}));
vi.mock("./project-field-mutation-service", async (original) => ({
  ...(await original<object>()),
  githubNativeProjectFieldService: { enqueueExistingValues: h.values },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import {
  createdFieldConfigurationMatches,
  finishProjectPublication,
  nativeFieldCreationWasCancelled,
  recordCreatedNativeField,
  withOwnedClaim,
} from "./project-publication-receipts";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001",
  actor = "01900000-0000-7000-8000-000000000002",
  projectId = "01900000-0000-7000-8000-000000000003",
  mirrorId = "01900000-0000-7000-8000-000000000004",
  fieldId = "01900000-0000-7000-8000-000000000005",
  installationId = "01900000-0000-7000-8000-000000000006",
  optionId = "01900000-0000-7000-8000-000000000007";
const now = "2026-12-04T12:00:00Z",
  done = { hasNextPage: false, endCursor: null };
function source() {
  return {
    fields: {
      nodes: [
        {
          __typename: "ProjectV2Field",
          id: "old-field",
          name: "Existing",
          dataType: GitHubProjectCustomFieldType.Text,
        },
      ],
      pageInfo: done,
    },
    items: {
      nodes: [
        {
          id: "ITEM",
          fieldValues: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: "unread-values" },
          },
        },
      ],
      pageInfo: { hasNextPage: true, endCursor: "unread-items" },
    },
    title: "Retained Project metadata",
  };
}
function mirror(): GitHubProjectMirror {
  return {
    id: mirrorId,
    organizationId: org,
    projectId,
    installationId,
    host: "github.com",
    nodeId: "P",
    ownerId: "O",
    url: "https://github.com/orgs/closedloop-ai/projects/1",
    state: GitHubIssueSyncState.Pending,
    source: source(),
    confirmed: {},
    conflict: null,
    observedAt: new Date("2026-12-04T11:00:00Z"),
  };
}
function claim(): GitHubSyncRequest {
  return {
    id: "job",
    organizationId: org,
    actorId: actor,
    subjectKey: "project",
    operationKey: "create-field",
    kind: GitHubSyncWorkKind.PublishProject,
    claimGeneration: 1,
    claimedAt: new Date(),
    attempts: 0,
    nextAttemptAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: {
      command: {
        kind: GitHubProjectCommandKind.CreateField,
        projectId,
        nativeFieldId: fieldId,
        name: "Estimate",
        dataType: GitHubProjectCustomFieldType.Number,
      },
    },
  };
}
const observed = {
  __typename: "ProjectV2Field",
  id: "F",
  name: "operation-marker",
  dataType: GitHubProjectCustomFieldType.Number,
};
beforeEach(() => {
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.customField.findFirst.mockResolvedValue({ id: fieldId });
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
  h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
  h.db.gitHubInstallationRepository.findMany.mockResolvedValue([]);
  h.field.mockResolvedValue({
    id: fieldId,
    name: "Estimate",
    fieldType: CustomFieldType.Number,
    enumOptions: [],
  });
});
describe("native Project field creation receipts", () => {
  it("binds the existing native field with a typed baseline before source re-observation", async () => {
    expect(
      await recordCreatedNativeField(
        claim(),
        mirror(),
        "F",
        fieldId,
        observed,
        now
      )
    ).toBe(true);
    expect(h.db.gitHubProjectFieldMirror.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          projectMirrorId: mirrorId,
          providerFieldId: "F",
          customFieldId: fieldId,
          namePrefix: "",
          confirmedDefinition: {
            name: "Estimate",
            dataType: GitHubProjectCustomFieldType.Number,
            configuration: {},
          },
          enumOptionIds: {},
        },
      })
    );
    expect(h.values).toHaveBeenCalledWith(org, actor, fieldId, mirrorId, "F");
  });
  it("patches only the observed field and preserves independently incomplete source pages", async () => {
    await recordCreatedNativeField(
      claim(),
      mirror(),
      "F",
      fieldId,
      observed,
      now
    );
    const data = h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data;
    expect(data.source.items).toEqual(source().items);
    expect(data.source.fields.pageInfo).toEqual(done);
    expect(
      data.source.fields.nodes.map((field: { id: string }) => field.id)
    ).toEqual(["old-field", "F"]);
    expect(data.source.title).toBe("Retained Project metadata");
    expect(data).toMatchObject({
      state: GitHubIssueSyncState.Pending,
      observedAt: new Date(now),
    });
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(org, {
      subjectKey: `project-fields:${mirrorId}`,
      operationKey: `project-fields:${mirrorId}`,
      kind: GitHubSyncWorkKind.ProjectFields,
      payload: { projectMirrorId: mirrorId },
    });
  });
  it("serializes with Project source imports before locking the publication claim", async () => {
    await recordCreatedNativeField(
      claim(),
      mirror(),
      "F",
      fieldId,
      observed,
      now
    );
    expect(h.db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      h.db.gitHubSyncRequest.updateMany.mock.invocationCallOrder[0]
    );
    expect(h.db.$executeRaw.mock.calls[0].slice(1)).toContain(
      `github-project:${org}:P`
    );
  });
  it("is idempotent by provider field identity and preserves an old native prefix while retiring prior identities", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      providerFieldId: "old-provider",
      namePrefix: "Delivery / ",
    });
    await recordCreatedNativeField(
      claim(),
      mirror(),
      "F",
      fieldId,
      observed,
      now
    );
    expect(
      h.db.gitHubProjectFieldMirror.upsert.mock.calls[0][0].create.namePrefix
    ).toBe("Delivery / ");
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          projectMirrorId: mirrorId,
          customFieldId: fieldId,
          providerFieldId: { not: "F" },
          projectMirror: { organizationId: org },
        },
        data: { deletedAt: expect.any(Date) },
      })
    );
  });
  it("maps actual newly observed provider option IDs to existing native option IDs", async () => {
    const request = claim();
    const command = {
      kind: GitHubProjectCommandKind.CreateField,
      projectId,
      nativeFieldId: fieldId,
      name: "Stage",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
    };
    request.payload = { command };
    h.field.mockResolvedValue({
      id: fieldId,
      name: "Stage",
      fieldType: CustomFieldType.Enum,
      enumOptions: [
        {
          id: optionId,
          name: "Ready",
          color: CustomFieldOptionColor.Blue,
          enabled: true,
          sortOrder: 0,
        },
      ],
    });
    await recordCreatedNativeField(
      request,
      mirror(),
      "F",
      fieldId,
      {
        __typename: "ProjectV2SingleSelectField",
        id: "F",
        name: "marker",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        options: [
          {
            id: "new-source-option",
            name: "Ready",
            color: "BLUE",
            description: "Source description",
          },
        ],
      },
      now
    );
    expect(
      h.db.gitHubProjectFieldMirror.upsert.mock.calls[0][0].create.enumOptionIds
    ).toEqual({ "new-source-option": optionId });
  });
  it("does not replace a newer Project observation with an older creation inventory", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      observedAt: new Date("2026-12-04T13:00:00Z"),
    });
    expect(
      await recordCreatedNativeField(
        claim(),
        mirror(),
        "F",
        fieldId,
        observed,
        now
      )
    ).toBe(false);
    expect(h.db.gitHubProjectFieldMirror.upsert).not.toHaveBeenCalled();
    expect(h.values).not.toHaveBeenCalled();
  });
  it("never creates a replacement native field when the original native target disappeared", async () => {
    h.field.mockResolvedValue(null);
    await expect(
      recordCreatedNativeField(claim(), mirror(), "F", fieldId, observed, now)
    ).rejects.toThrow("Native Project field publication target unavailable");
    expect(h.db.gitHubProjectFieldMirror.upsert).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("reauthorizes the original actor at the receipt boundary", async () => {
    h.db.user.findFirst.mockResolvedValue(null);
    await expect(
      recordCreatedNativeField(claim(), mirror(), "F", fieldId, observed, now)
    ).rejects.toThrow("Native Project field publication target unavailable");
    expect(h.values).not.toHaveBeenCalled();
  });
  it("cannot bind a native field from another queued command", async () => {
    await expect(
      recordCreatedNativeField(
        claim(),
        mirror(),
        "F",
        installationId,
        observed,
        now
      )
    ).rejects.toThrow("Invalid native Project field creation receipt");
    expect(h.db.gitHubProjectFieldMirror.upsert).not.toHaveBeenCalled();
  });
  it("stops a superseded receipt before writing mappings or field values", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    expect(
      await recordCreatedNativeField(
        claim(),
        mirror(),
        "F",
        fieldId,
        observed,
        now
      )
    ).toBe(false);
    expect(h.db.gitHubProjectFieldMirror.upsert).not.toHaveBeenCalled();
    expect(h.values).not.toHaveBeenCalled();
  });
  it("does not invent a complete source snapshot when no field page has been observed", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      source: { title: "Metadata only" },
    });
    await recordCreatedNativeField(
      claim(),
      mirror(),
      "F",
      fieldId,
      observed,
      now
    );
    expect(h.db.gitHubProjectMirror.updateMany).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
    expect(h.values).toHaveBeenCalled();
  });
});
describe("creation cancellation and Project publication continuation", () => {
  it("requires native deletion, a mapped tombstone and complete inventory absence to recognize cancellation", async () => {
    h.db.customField.findFirst.mockResolvedValue(null);
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      providerFieldId: "F",
    });
    expect(
      await nativeFieldCreationWasCancelled(claim(), mirror(), fieldId, [])
    ).toBe(true);
    expect(
      await nativeFieldCreationWasCancelled(claim(), mirror(), fieldId, ["F"])
    ).toBe(false);
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    expect(
      await nativeFieldCreationWasCancelled(claim(), mirror(), fieldId, [])
    ).toBe(false);
  });
  it("does not call a still-existing native field cancelled", async () => {
    expect(
      await nativeFieldCreationWasCancelled(claim(), mirror(), fieldId, [])
    ).toBe(false);
  });
  it("reobserves an empty Project through its actual installation rather than inventing a repository", async () => {
    await finishProjectPublication(claim(), mirror(), {});
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(org, {
      subjectKey: "project:P",
      operationKey: "project-read:P",
      kind: GitHubSyncWorkKind.Project,
      payload: { installationId, projectId: "P" },
    });
    expect(h.queue.enqueue).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("keeps the native primary Project receipt separate from secondary memberships", async () => {
    const request = claim();
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue({
      id: "issue",
      confirmed: { nativeManagedProjectId: projectId },
    });
    await finishProjectPublication(
      request,
      mirror(),
      {},
      {
        artifactId: fieldId,
        repositoryId: installationId,
        primaryProjectId: projectId,
      }
    );
    expect(
      h.db.gitHubIssueMirror.updateMany.mock.calls[0][0].data.confirmed
        .nativeManagedProjectId
    ).toBe(projectId);
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        kind: GitHubSyncWorkKind.IssueProjectMembership,
        payload: { artifactId: fieldId, projectMirrorIds: [] },
      })
    );
  });
});

describe("independent Project conflict preservation", () => {
  it("keeps an existing metadata conflict visible while an unrelated field command finishes", async () => {
    const conflicts = {
      name: { local: "Native name", remote: "GitHub name" },
      "customField:OTHER": { local: 1, remote: 2 },
    };
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      conflict: conflicts,
    });
    await finishProjectPublication(claim(), mirror(), {});
    expect(h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data).toEqual({
      state: GitHubIssueSyncState.Conflict,
    });
  });
  it("retains non-core conflicts and newer metadata conflicts during metadata acknowledgement", async () => {
    const conflicts = {
      name: { local: "Newer native", remote: "Newer GitHub" },
      "customField:OTHER": { local: 1, remote: 2 },
    };
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      conflict: conflicts,
    });
    await finishProjectPublication(claim(), mirror(), {
      conflict: Prisma.DbNull,
    });
    expect(h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data).toEqual({
      state: GitHubIssueSyncState.Conflict,
      conflict: conflicts,
    });
  });
  it("does not hide a metadata conflict while recording a newly created native field", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      conflict: { name: { local: "Native", remote: "GitHub" } },
    });
    await recordCreatedNativeField(
      claim(),
      mirror(),
      "F",
      fieldId,
      observed,
      now
    );
    expect(
      h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data.state
    ).toBe(GitHubIssueSyncState.Conflict);
  });
});

describe("native field type admission", () => {
  it("rejects a receipt whose native and provider field types disagree", async () => {
    h.field.mockResolvedValue({
      id: fieldId,
      name: "Estimate",
      fieldType: CustomFieldType.Text,
      enumOptions: [],
    });
    await expect(
      recordCreatedNativeField(claim(), mirror(), "F", fieldId, observed, now)
    ).rejects.toThrow("Native Project field publication target unavailable");
    expect(h.db.gitHubProjectFieldMirror.upsert).not.toHaveBeenCalled();
  });
});

describe("observed field configuration receipts", () => {
  it("verifies names, colors, descriptions and order while accepting newly allocated provider option IDs", () => {
    const command = {
      kind: GitHubProjectCommandKind.CreateField,
      projectId,
      name: "Stage",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
      configuration: {
        singleSelectOptions: [
          {
            name: "Ready",
            color: "BLUE" as const,
            description: "Exact human description",
          },
        ],
      },
    };
    const field = {
      __typename: "ProjectV2SingleSelectField",
      id: "F",
      name: "Stage",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
      options: [
        {
          id: "new-provider-id",
          name: "Ready",
          color: "BLUE",
          description: "Exact human description",
        },
      ],
    };
    expect(createdFieldConfigurationMatches(command, field)).toBe(true);
    expect(
      createdFieldConfigurationMatches(command, {
        ...field,
        options: [
          {
            id: "new-provider-id",
            name: "Ready",
            color: "RED",
            description: "Exact human description",
          },
        ],
      })
    ).toBe(false);
    expect(
      createdFieldConfigurationMatches(command, { ...field, options: [] })
    ).toBe(false);
  });
});

describe("Project publication lease ownership", () => {
  it("rejects a reclaimed lease even when the operation generation is unchanged", async () => {
    const expired = claim();
    const replacementLease = new Date(expired.claimedAt!.getTime() + 120_000);
    h.db.gitHubSyncRequest.updateMany.mockImplementation(async ({ where }) => ({
      count:
        where.claimedAt === undefined ||
        where.claimedAt.getTime() === replacementLease.getTime()
          ? 1
          : 0,
    }));
    const action = vi.fn();
    expect(await withOwnedClaim(expired, action, "P")).toBe(false);
    expect(action).not.toHaveBeenCalled();
    expect(
      await withOwnedClaim(
        { ...expired, claimedAt: replacementLease },
        action,
        "P"
      )
    ).toBeUndefined();
    expect(action).toHaveBeenCalledOnce();
  });
});
