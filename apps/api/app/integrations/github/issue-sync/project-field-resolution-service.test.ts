import {
  CustomFieldEntityType,
  CustomFieldOptionColor,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
  GitHubSyncConflictChoice,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import type { GitHubSyncRequest, Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    user: { findFirst: vi.fn() },
    gitHubProjectMirror: { findFirst: vi.fn() },
    gitHubProjectFieldMirror: { update: vi.fn() },
    gitHubIssueMirror: { findFirst: vi.fn() },
    customFieldValue: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
  },
  source: {
    readContext: vi.fn(),
    readMapping: vi.fn(),
    completeSnapshot: vi.fn(),
    applyDefinition: vi.fn(),
    adoptOptionIdentities: vi.fn(),
    lockNativeDefinition: vi.fn(),
  },
  items: {
    lockClaim: vi.fn(),
    lockMapping: vi.fn(),
    persistConflicts: vi.fn(),
    seedAndLockValues: vi.fn(),
    sourceValueForItem: vi.fn(),
  },
  field: vi.fn(),
  deleteField: vi.fn(),
  setValue: vi.fn(),
  detach: vi.fn(),
  enqueueDefinition: vi.fn(),
  enqueueValue: vi.fn(),
  membership: vi.fn(),
  queue: { enqueueLatest: vi.fn(), settle: vi.fn(), reschedule: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { JsonNull: null },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/app/custom-fields/enum-options-service", () => ({
  ENUM_OPTION_UPDATE_TX_OPTIONS: { timeout: 30_000 },
}));
vi.mock("@/app/custom-fields/service", () => ({
  customFieldsService: { findById: h.field, deleteField: h.deleteField },
}));
vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: {
    setValueForEntityInTransaction: h.setValue,
    detachField: h.detach,
  },
}));
vi.mock("./project-field-source-service", () => h.source);
vi.mock("./project-field-context", () => ({
  readContext: h.source.readContext,
}));
vi.mock("./project-field-items", () => ({
  ...h.items,
  conflictKey: (id: string, item?: string) =>
    `customField:${id}${item ? `:${item}` : ""}`,
}));
vi.mock("./project-field-mutation-service", () => ({
  githubNativeProjectFieldService: {
    enqueueDefinition: h.enqueueDefinition,
    enqueueValue: h.enqueueValue,
  },
}));
vi.mock("./project-mutation-service", () => ({
  githubProjectMutationService: { enqueueCommand: h.membership },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import { githubProjectFieldResolutionService } from "./project-field-resolution-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001",
  actor = "01900000-0000-7000-8000-000000000002",
  projectId = "01900000-0000-7000-8000-000000000003",
  mirrorId = "01900000-0000-7000-8000-000000000004",
  artifactId = "01900000-0000-7000-8000-000000000005";
const done = { hasNextPage: false, endCursor: null };
const localDefinition = {
  name: "Local",
  dataType: GitHubProjectCustomFieldType.Number,
  configuration: {},
};
const remoteDefinition = { ...localDefinition, name: "Remote" };
function source() {
  return {
    __typename: "ProjectV2",
    id: "P",
    title: "Delivery",
    number: 1,
    url: "https://github.com/orgs/closedloop-ai/projects/1",
    closed: false,
    shortDescription: null,
    readme: null,
    updatedAt: "2026-12-04T00:00:00Z",
    owner: { id: "O" },
    fields: {
      nodes: [
        {
          __typename: "ProjectV2Field",
          id: "F",
          name: "Remote",
          dataType: GitHubProjectCustomFieldType.Number,
        },
      ],
      pageInfo: done,
    },
    items: {
      nodes: [
        {
          id: "item",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "I" },
          fieldValues: { nodes: [], pageInfo: done },
        },
      ],
      pageInfo: done,
    },
  };
}
function context() {
  return {
    mirror: { id: mirrorId, projectId, organizationId: org, source: source() },
  };
}
function mapping() {
  return {
    id: "mapping",
    projectMirrorId: mirrorId,
    providerFieldId: "F",
    customFieldId: "field",
    namePrefix: "Delivery / ",
    confirmedDefinition: localDefinition,
    confirmedValues: { item: { number: 1 } },
    itemArtifactIds: { item: artifactId },
    enumOptionIds: {},
    deletedAt: null,
  };
}
function claim(
  choice: GitHubSyncConflictChoice = GitHubSyncConflictChoice.Github,
  item = false
): GitHubSyncRequest & { payload: Prisma.JsonObject } {
  return {
    id: "job",
    organizationId: org,
    actorId: actor,
    claimGeneration: 1,
    subjectKey: "project-fields",
    operationKey: "project-field-resolution",
    kind: GitHubSyncWorkKind.ProjectFieldResolution,
    attempts: 0,
    nextAttemptAt: new Date(),
    claimedAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: {
      projectMirrorId: mirrorId,
      providerFieldId: "F",
      actorId: actor,
      choice,
      local: item ? { number: 2 } : localDefinition,
      remote: item ? { number: 3 } : remoteDefinition,
      ...(item ? { itemId: "item" } : {}),
    },
  };
}
beforeEach(() => {
  h.source.readContext.mockResolvedValue(context());
  h.source.completeSnapshot.mockReturnValue(true);
  h.source.readMapping.mockResolvedValue(mapping());
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.items.lockClaim.mockResolvedValue(true);
  h.items.lockMapping.mockResolvedValue(mapping());
  h.field.mockResolvedValue({
    id: "field",
    name: "Delivery / Local",
    fieldType: CustomFieldType.Number,
    enumOptions: [],
  });
  h.source.adoptOptionIdentities.mockReturnValue({});
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({ artifactId });
  h.db.customFieldValue.findFirst.mockResolvedValue({ numberValue: 2 });
  h.items.sourceValueForItem.mockReturnValue({
    __typename: "ProjectV2ItemFieldNumberValue",
    number: 3,
  });
  h.setValue.mockResolvedValue(Result.ok({}));
  h.membership.mockResolvedValue(Result.ok({ accepted: true }));
});
describe("durable Project custom field conflict resolution", () => {
  it("captures the exact competing pair and queues work without applying native values in the conflict transaction", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      id: mirrorId,
      fieldMirrors: [mapping()],
      conflict: {
        "customField:F:item": { local: { number: 2 }, remote: { number: 3 } },
      },
    });
    await githubProjectFieldResolutionService.resolveQueuedConflicts(
      org,
      actor,
      projectId,
      { "customField:F:item": GitHubSyncConflictChoice.Github }
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({
          local: { number: 2 },
          remote: { number: 3 },
          itemId: "item",
        }),
      })
    );
    expect(h.setValue).not.toHaveBeenCalled();
  });
  it("applies Remote definition through the existing native field service", async () => {
    await githubProjectFieldResolutionService.executeResolution(claim());
    expect(h.source.applyDefinition).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ id: "field" }),
      "Delivery / ",
      remoteDefinition,
      {}
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("advances the baseline and queues Local publication using the original resolving actor", async () => {
    await githubProjectFieldResolutionService.executeResolution(
      claim(GitHubSyncConflictChoice.Local)
    );
    expect(h.enqueueDefinition).toHaveBeenCalledWith(
      org,
      actor,
      "field",
      localDefinition
    );
    expect(h.source.applyDefinition).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectFieldMirror.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { confirmedDefinition: remoteDefinition, enumOptionIds: {} },
      })
    );
  });
  it("re-conflicts if the native definition changed after the operator selected a pair", async () => {
    h.field.mockResolvedValue({
      id: "field",
      name: "Delivery / Newer local",
      fieldType: CustomFieldType.Number,
      enumOptions: [],
    });
    await githubProjectFieldResolutionService.executeResolution(claim());
    expect(h.source.applyDefinition).not.toHaveBeenCalled();
    expect(h.items.persistConflicts).toHaveBeenCalledWith(
      h.db,
      expect.anything(),
      {
        "customField:F": {
          local: { ...localDefinition, name: "Newer local" },
          remote: remoteDefinition,
          label: "Delivery / Newer local",
        },
      }
    );
  });
  it("keeps GitHub's definition over a local one GitHub cannot represent instead of retrying", async () => {
    const field = unrepresentableField();
    h.field.mockResolvedValue(field);
    await githubProjectFieldResolutionService.executeResolution(
      unrepresentableClaim(GitHubSyncConflictChoice.Github, field.name)
    );
    expect(h.source.applyDefinition).toHaveBeenCalledWith(
      org,
      expect.objectContaining({ id: "field" }),
      "Delivery / ",
      remoteDefinition,
      {}
    );
    expect(h.items.persistConflicts).toHaveBeenCalledWith(
      h.db,
      expect.anything(),
      { "customField:F": null }
    );
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("leaves the conflict open when Local is chosen for a definition GitHub cannot represent", async () => {
    const field = unrepresentableField();
    h.field.mockResolvedValue(field);
    await githubProjectFieldResolutionService.executeResolution(
      unrepresentableClaim(GitHubSyncConflictChoice.Local, field.name)
    );
    expect(h.source.applyDefinition).not.toHaveBeenCalled();
    expect(h.enqueueDefinition).not.toHaveBeenCalled();
    expect(h.items.persistConflicts).not.toHaveBeenCalled();
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("reauthorizes the original actor and keeps blocked work durable after access is removed", async () => {
    h.db.user.findFirst.mockResolvedValue(null);
    await githubProjectFieldResolutionService.executeResolution(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.PublicationPermissionRequired,
      300
    );
    expect(h.source.applyDefinition).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("stops superseded claims before native resolution", async () => {
    h.items.lockClaim.mockResolvedValue(false);
    await githubProjectFieldResolutionService.executeResolution(claim());
    expect(h.source.applyDefinition).not.toHaveBeenCalled();
    expect(h.enqueueDefinition).not.toHaveBeenCalled();
  });
  it("applies Remote item value only to the existing ISS Document", async () => {
    await githubProjectFieldResolutionService.executeResolution(
      claim(GitHubSyncConflictChoice.Github, true)
    );
    expect(h.setValue).toHaveBeenCalledWith(
      h.db,
      "field",
      CustomFieldEntityType.Document,
      artifactId,
      org,
      3
    );
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("re-conflicts if source item changed again after the operator selected a pair", async () => {
    h.items.sourceValueForItem.mockReturnValue({
      __typename: "ProjectV2ItemFieldNumberValue",
      number: 4,
    });
    await githubProjectFieldResolutionService.executeResolution(
      claim(GitHubSyncConflictChoice.Github, true)
    );
    expect(h.setValue).not.toHaveBeenCalled();
    expect(h.items.persistConflicts).toHaveBeenCalledWith(
      h.db,
      expect.anything(),
      {
        "customField:F:item": {
          local: { number: 2 },
          remote: { number: 4 },
          label: "Remote",
        },
      }
    );
  });
  it("does not settle a rejected native value write and erase its retry", async () => {
    h.setValue.mockResolvedValue(Result.err(Status.BadRequest));
    await githubProjectFieldResolutionService.executeResolution(
      claim(GitHubSyncConflictChoice.Github, true)
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.NativeProjectFieldValueRejected,
      30
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("Local resolution of removed membership re-adds that ISS before queuing its field value", async () => {
    const current = context();
    current.mirror.source.items.nodes = [];
    h.source.readContext.mockResolvedValue(current);
    const request = claim(GitHubSyncConflictChoice.Local, true);
    Object.assign(request.payload, { remote: null });
    await githubProjectFieldResolutionService.executeResolution(request);
    expect(h.membership).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.Membership,
      projectId,
      artifactId,
      present: true,
    });
    expect(h.enqueueValue).toHaveBeenCalledWith(
      org,
      actor,
      "field",
      artifactId
    );
    expect(h.membership.mock.invocationCallOrder[0]).toBeLessThan(
      h.enqueueValue.mock.invocationCallOrder[0]
    );
  });
  it("Remote resolution of removed membership clears the value and its Document setting", async () => {
    const current = context();
    current.mirror.source.items.nodes = [];
    h.source.readContext.mockResolvedValue(current);
    const request = claim(GitHubSyncConflictChoice.Github, true);
    Object.assign(request.payload, { remote: null });
    await githubProjectFieldResolutionService.executeResolution(request);
    expect(h.setValue).toHaveBeenCalledWith(
      h.db,
      "field",
      CustomFieldEntityType.Document,
      artifactId,
      org,
      null
    );
    expect(h.detach).toHaveBeenCalledWith(
      "field",
      CustomFieldEntityType.Document,
      artifactId,
      org
    );
  });
  it("membership publication failure leaves the conflict and retry intact", async () => {
    const current = context();
    current.mirror.source.items.nodes = [];
    h.source.readContext.mockResolvedValue(current);
    h.membership.mockResolvedValue(Result.err(Status.Forbidden));
    const request = claim(GitHubSyncConflictChoice.Local, true);
    Object.assign(request.payload, { remote: null });
    await githubProjectFieldResolutionService.executeResolution(request);
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectMembershipPublicationRequired,
      30
    );
    expect(h.items.persistConflicts).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
});

function unrepresentableField() {
  return {
    id: "field",
    name: "Delivery / Stage",
    fieldType: CustomFieldType.Enum,
    enumOptions: [
      {
        id: "nativeA",
        name: "A",
        sortOrder: 0,
        color: CustomFieldOptionColor.Teal,
        enabled: true,
      },
    ],
  };
}
function unrepresentableClaim(choice: GitHubSyncConflictChoice, name: string) {
  const base = claim(choice);
  return {
    ...base,
    payload: {
      projectMirrorId: mirrorId,
      providerFieldId: "F",
      actorId: actor,
      choice,
      local: { name },
      remote: remoteDefinition,
    },
  };
}
