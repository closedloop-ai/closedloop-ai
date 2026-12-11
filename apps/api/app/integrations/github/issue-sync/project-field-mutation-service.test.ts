import {
  CustomFieldEntityType,
  CustomFieldOptionColor,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import {
  GitHubIssueSyncState,
  GitHubProjectCommandKind,
  GitHubProjectCustomFieldType,
} from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import type { GitHubSyncRequest, Prisma } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  depth: 0,
  projectState: null as GitHubIssueSyncState | null,
  db: {
    gitHubSyncRequest: {
      updateMany: vi.fn(),
      findMany: vi.fn(),
      findFirst: vi.fn(),
    },
    user: { findFirst: vi.fn() },
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubProjectFieldMirror: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
    },
    gitHubIssueMirror: { findFirst: vi.fn() },
    customField: { findFirst: vi.fn() },
    customFieldSetting: { findFirst: vi.fn() },
    customFieldValue: { findFirst: vi.fn(), findMany: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
  field: vi.fn(),
  command: vi.fn(),
  queue: {
    enqueue: vi.fn(),
    enqueueLatest: vi.fn(),
    reschedule: vi.fn(),
    settle: vi.fn(),
    refreshBeforeWrite: vi.fn(),
  },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: async (fn: (db: typeof h.db) => unknown) => {
      h.depth += 1;
      try {
        return await fn(h.db);
      } finally {
        h.depth -= 1;
      }
    },
  }),
}));
vi.mock("@/app/custom-fields/enum-options-service", () => ({
  ENUM_OPTION_UPDATE_TX_OPTIONS: { timeout: 30_000 },
}));
vi.mock("@/app/custom-fields/service", () => ({
  customFieldsService: { findById: h.field },
}));
vi.mock("./project-mutation-service", () => ({
  githubProjectMutationService: { enqueueCommand: h.command },
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));
const conflicts = vi.hoisted(() => ({
  readContext: vi.fn(),
  persistConflicts: vi.fn(),
}));
vi.mock("./project-field-items", () => ({
  conflictKey: (id: string) => `customField:${id}`,
  persistConflicts: conflicts.persistConflicts,
}));
vi.mock("./project-field-context", () => ({
  readContext: conflicts.readContext,
}));

import {
  githubNativeProjectFieldService,
  NativeFieldAction,
} from "./project-field-mutation-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001",
  actor = "01900000-0000-7000-8000-000000000002",
  projectId = "01900000-0000-7000-8000-000000000003",
  mirrorId = "01900000-0000-7000-8000-000000000004",
  fieldId = "01900000-0000-7000-8000-000000000005",
  artifactId = "01900000-0000-7000-8000-000000000006",
  optionId = "01900000-0000-7000-8000-000000000007";
function definition() {
  return {
    name: "Estimate",
    dataType: GitHubProjectCustomFieldType.Number,
    configuration: {},
  };
}
function mapping() {
  return {
    id: "mapping",
    projectMirrorId: mirrorId,
    customFieldId: fieldId,
    providerFieldId: "F",
    namePrefix: "Delivery / ",
    enumOptionIds: {},
    confirmedDefinition: definition(),
    itemArtifactIds: { ITEM: artifactId },
    deletedAt: null,
  };
}
function field(fieldType: CustomFieldType = CustomFieldType.Number) {
  return {
    id: fieldId,
    name: "Delivery / Estimate",
    fieldType,
    enumOptions: [],
  };
}
function claim(
  action = NativeFieldAction.Value as NativeFieldAction,
  extra: Prisma.JsonObject = {}
): GitHubSyncRequest {
  return {
    id: "job",
    organizationId: org,
    actorId: actor,
    subjectKey: "native-field",
    operationKey: "native-field",
    kind: GitHubSyncWorkKind.NativeFieldMutation,
    claimGeneration: 1,
    claimedAt: new Date(),
    attempts: 0,
    nextAttemptAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    payload: {
      projectMirrorId: mirrorId,
      customFieldId: fieldId,
      action,
      ...(action === NativeFieldAction.Value ? { artifactId } : {}),
      ...extra,
    },
  };
}
function stored(numberValue: number | null) {
  return {
    textValue: null,
    numberValue,
    dateValue: null,
    enumValueId: null,
    multiEnumValueIds: [],
  };
}
beforeEach(() => {
  h.depth = 0;
  h.projectState = GitHubIssueSyncState.Current;
  h.db.gitHubProjectMirror.updateMany.mockImplementation(
    ({
      where,
      data,
    }: {
      where: {
        id?: string;
        organizationId?: string;
        state?: { not: GitHubIssueSyncState };
      };
      data: { state: GitHubIssueSyncState };
    }) => {
      if (
        (where.id !== undefined && where.id !== mirrorId) ||
        (where.organizationId !== undefined && where.organizationId !== org) ||
        h.projectState === where.state?.not
      ) {
        return Promise.resolve({ count: 0 });
      }
      h.projectState = data.state;
      return Promise.resolve({ count: 1 });
    }
  );
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.user.findFirst.mockResolvedValue({ id: actor });
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
    id: mirrorId,
    projectId,
    nodeId: "P",
    conflict: {},
  });
  h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(mapping());
  h.db.gitHubProjectFieldMirror.findMany.mockResolvedValue([
    { projectMirrorId: mirrorId, deletedAt: null },
  ]);
  h.db.gitHubIssueMirror.findFirst.mockResolvedValue({ id: "issue" });
  h.db.customField.findFirst.mockResolvedValue({ id: fieldId });
  h.db.customFieldSetting.findFirst.mockResolvedValue({ id: "setting" });
  h.db.customFieldValue.findFirst.mockResolvedValue(stored(0));
  h.db.customFieldValue.findMany.mockResolvedValue([]);
  h.db.gitHubSyncRequest.findMany.mockResolvedValue([]);
  h.db.$queryRaw.mockImplementation((strings: TemplateStringsArray) =>
    strings.join(" ").includes('AS "projectMirrorId"')
      ? [{ projectMirrorId: mirrorId }]
      : [{ itemIds: ["ITEM"] }]
  );
  h.field.mockResolvedValue(field());
  h.command.mockImplementation(() => {
    if (h.depth === 0) {
      throw new Error("Command enqueue must retain the source claim lock");
    }
    return Result.ok({ accepted: true });
  });
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
});
describe("native Project item values to original-actor commands", () => {
  it("queues an original-actor command from current native storage, preserving numeric zero", async () => {
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.SetFieldValue,
      projectId,
      itemId: "ITEM",
      fieldId: "F",
      value: { number: 0 },
    });
    expect(h.db.customFieldValue.findFirst.mock.calls[0][0].where).toEqual({
      organizationId: org,
      customFieldId: fieldId,
      entityType: CustomFieldEntityType.Document,
      entityId: artifactId,
    });
  });
  it("re-reads a later native value instead of retaining a value from enqueue time", async () => {
    h.db.customFieldValue.findFirst.mockResolvedValue(stored(42));
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Value, { desired: { number: 1 } })
    );
    expect(h.command.mock.calls[0][2].value).toEqual({ number: 42 });
  });
  it("publishes clear as ClearFieldValue rather than a fabricated default", async () => {
    h.db.customFieldValue.findFirst.mockResolvedValue(stored(null));
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.ClearFieldValue,
      projectId,
      itemId: "ITEM",
      fieldId: "F",
    });
  });
  it("keeps an empty text value distinct from clearing", async () => {
    h.field.mockResolvedValue(field(CustomFieldType.Text));
    h.db.customFieldValue.findFirst.mockResolvedValue({
      ...stored(null),
      textValue: "",
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command.mock.calls[0][2].value).toEqual({ text: "" });
  });
  it("maps a source option by durable ID instead of its visible label", async () => {
    h.field.mockResolvedValue(field(CustomFieldType.Enum));
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      enumOptionIds: { providerOption: optionId },
    });
    h.db.customFieldValue.findFirst.mockResolvedValue({
      ...stored(null),
      enumValueId: optionId,
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command.mock.calls[0][2].value).toEqual({
      singleSelectOptionId: "providerOption",
    });
  });
  it("waits for new native options to publish before sending their values", async () => {
    h.field.mockResolvedValue(field(CustomFieldType.Enum));
    h.db.customFieldValue.findFirst.mockResolvedValue({
      ...stored(null),
      enumValueId: optionId,
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({
          action: NativeFieldAction.Definition,
        }),
      })
    );
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.EnumOptionPublicationPending,
      5
    );
  });
  it("ignores an unrelated item's conflict but blocks the exact item conflict", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      id: mirrorId,
      projectId,
      nodeId: "P",
      conflict: {
        "customField:F:OTHER": { local: 1, remote: 2 },
        "customField:F10": { local: 1, remote: 2 },
      },
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).toHaveBeenCalledOnce();
    h.command.mockClear();
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      id: mirrorId,
      projectId,
      nodeId: "P",
      conflict: { "customField:F:ITEM": { local: 1, remote: 2 } },
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.FieldConflict,
      300
    );
  });
  it("waits for source membership receipt instead of creating a duplicate ISS", async () => {
    h.db.$queryRaw.mockResolvedValue([{ itemIds: [] }]);
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "membership" });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectMembershipRequired,
      5
    );
    expect(h.db.gitHubSyncRequest.findFirst.mock.calls[0][0].where).toEqual({
      organizationId: org,
      OR: [
        {
          kind: {
            in: [
              GitHubSyncWorkKind.CreateIssue,
              GitHubSyncWorkKind.NativeProjectMembership,
            ],
          },
          payload: { path: ["artifactId"], equals: artifactId },
        },
        {
          kind: GitHubSyncWorkKind.PublishProject,
          payload: { path: ["command", "artifactId"], equals: artifactId },
        },
        {
          kind: GitHubSyncWorkKind.Project,
          payload: { path: ["projectId"], equals: "P" },
        },
        {
          kind: GitHubSyncWorkKind.ProjectFields,
          payload: { path: ["projectMirrorId"], equals: mirrorId },
        },
      ],
    });
  });
  it("settles a value intent for a document outside the Project when no membership work is pending", async () => {
    h.db.$queryRaw.mockResolvedValue([{ itemIds: [] }]);
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue(null);
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalledWith(
      expect.objectContaining({ id: claim().id })
    );
  });
  it("does not publish values to a field detached from this Project", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      deletedAt: new Date(),
    });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("refuses a source issue that lost access before a queued native edit executes", async () => {
    h.db.gitHubIssueMirror.findFirst.mockResolvedValue(null);
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.IssueMappingRequired,
      300
    );
  });
});
describe("native field definition, deletion and rebind", () => {
  it("updates the existing provider field while stripping only its owned Project prefix", async () => {
    h.field.mockResolvedValue({
      ...field(),
      name: "Delivery / Estimate renamed",
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(h.command).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.UpdateField,
      projectId,
      fieldId: "F",
      name: "Estimate renamed",
      configuration: {},
    });
  });
  it("creates only an explicitly attached native field and carries its identity into the durable command", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.field.mockResolvedValue({ ...field(), name: "Estimate" });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(h.command).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.CreateField,
      projectId,
      nativeFieldId: fieldId,
      name: "Estimate",
      dataType: GitHubProjectCustomFieldType.Number,
      configuration: {},
    });
  });
  it.each([
    {
      case: "a Teal option",
      option: { color: CustomFieldOptionColor.Teal, enabled: true },
    },
    {
      case: "a disabled mapped option",
      option: { color: CustomFieldOptionColor.Blue, enabled: false },
    },
  ])(
    "records $case GitHub cannot represent as a field conflict and settles",
    async ({ option }) => {
      const context = { mirror: { id: mirrorId, organizationId: org } };
      conflicts.readContext.mockResolvedValue(context);
      const stage = {
        name: "Stage",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        configuration: {
          singleSelectOptions: [
            { id: "sourceA", name: "A", color: "BLUE", description: "" },
          ],
        },
      };
      h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
        ...mapping(),
        confirmedDefinition: stage,
        enumOptionIds: { sourceA: "nativeA" },
      });
      h.field.mockResolvedValue({
        ...field(CustomFieldType.Enum),
        name: "Delivery / Stage",
        enumOptions: [{ id: "nativeA", name: "A", sortOrder: 0, ...option }],
      });
      await githubNativeProjectFieldService.execute(
        claim(NativeFieldAction.Definition)
      );
      expect(conflicts.readContext).toHaveBeenCalledWith(org, mirrorId);
      expect(conflicts.persistConflicts).toHaveBeenCalledWith(h.db, context, {
        "customField:F": {
          local: { name: "Delivery / Stage" },
          remote: stage,
          label: "Delivery / Stage",
        },
      });
      expect(h.command).not.toHaveBeenCalled();
      expect(h.queue.reschedule).not.toHaveBeenCalled();
      expect(h.queue.settle).toHaveBeenCalled();
    }
  );
  it("records an unrepresentable definition with no provider mapping as a failure before settling it", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.field.mockResolvedValue({
      ...field(CustomFieldType.Enum),
      name: "Stage",
      enumOptions: [
        {
          id: "nativeA",
          name: "A",
          sortOrder: 0,
          color: CustomFieldOptionColor.Teal,
          enabled: true,
        },
      ],
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(conflicts.persistConflicts).not.toHaveBeenCalled();
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.objectContaining({ id: expect.any(String) }),
      "invalid_native_option_color",
      300
    );
  });
  it("settles an unrepresentable definition with no provider mapping once its failure is recorded", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.field.mockResolvedValue({
      ...field(CustomFieldType.Enum),
      name: "Stage",
      enumOptions: [
        {
          id: "nativeA",
          name: "A",
          sortOrder: 0,
          color: CustomFieldOptionColor.Teal,
          enabled: true,
        },
      ],
    });
    await githubNativeProjectFieldService.execute({
      ...claim(NativeFieldAction.Definition),
      lastError: "invalid_native_option_color",
    });
    expect(h.queue.reschedule).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not blanket-export a field whose attachment was removed before execution", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.db.customFieldSetting.findFirst.mockResolvedValue(null);
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("publishes native field deletion from a retained tombstone", async () => {
    h.field.mockResolvedValue(null);
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      deletedAt: new Date(),
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(h.command).toHaveBeenCalledWith(org, actor, {
      kind: GitHubProjectCommandKind.DeleteField,
      projectId,
      fieldId: "F",
    });
  });
  it("detaches from one Project without deleting the global native field", async () => {
    await githubNativeProjectFieldService.enqueueDetach(
      org,
      actor,
      fieldId,
      projectId
    );
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith({
      where: {
        projectMirrorId: mirrorId,
        customFieldId: fieldId,
        projectMirror: { organizationId: org },
      },
      data: { deletedAt: expect.any(Date) },
    });
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        operationKey: `native-field:${mirrorId}:${fieldId}:definition`,
      })
    );
  });
  it("rebinds a source-deleted field using the same native field and preserves option descriptions", async () => {
    h.field.mockResolvedValue({
      ...field(CustomFieldType.Enum),
      name: "Delivery / Stage",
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
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      confirmedDefinition: null,
      enumOptionIds: { oldProviderId: optionId },
    });
    const metadataBaseline = {
      name: "Stage",
      dataType: GitHubProjectCustomFieldType.SingleSelect,
      configuration: {
        singleSelectOptions: [
          {
            id: "oldProviderId",
            name: "Ready",
            color: "BLUE",
            description: "Provider description",
          },
        ],
      },
    };
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition, { metadataBaseline })
    );
    expect(h.command).toHaveBeenCalledWith(
      org,
      actor,
      expect.objectContaining({
        kind: GitHubProjectCommandKind.CreateField,
        nativeFieldId: fieldId,
        configuration: {
          singleSelectOptions: [
            {
              name: "Ready",
              color: "BLUE",
              description: "Provider description",
            },
          ],
        },
      })
    );
  });
  it("chooses an active mapping before newer retired identities", async () => {
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(
      h.db.gitHubProjectFieldMirror.findFirst.mock.calls[0][0].orderBy
    ).toEqual([{ deletedAt: { sort: "asc", nulls: "first" } }, { id: "desc" }]);
  });
});
describe("durability and worker authorization", () => {
  it("does not enqueue commands from a superseded claim", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.db.customFieldValue.findFirst).not.toHaveBeenCalled();
  });
  it("reauthorizes the original actor before any queued work", async () => {
    h.db.user.findFirst.mockResolvedValue(null);
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.PublicationPermissionRequired,
      300
    );
  });
  it("stops provider-command enqueue when the write lease is no longer current", async () => {
    h.queue.refreshBeforeWrite.mockResolvedValue(false);
    await githubNativeProjectFieldService.execute(claim());
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("checks active installation and enabled sync before reading Project source", async () => {
    await githubNativeProjectFieldService.execute(claim());
    expect(
      h.db.gitHubProjectMirror.findFirst.mock.calls[0][0].where
    ).toMatchObject({
      organizationId: org,
      installation: { organizationId: org, status: "ACTIVE" },
      organization: { githubIssueSyncConfig: { enabled: true } },
    });
  });
  it("retains denied publication jobs instead of treating rejection as success", async () => {
    h.command.mockResolvedValue(Result.err(Status.Forbidden));
    await githubNativeProjectFieldService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.FieldPublicationDenied,
      300
    );
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("coalesces native value intents by field, Project and artifact, preserving original actor", async () => {
    await githubNativeProjectFieldService.enqueueValue(
      org,
      actor,
      fieldId,
      artifactId
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(org, {
      subjectKey: `native-field:${mirrorId}:${fieldId}`,
      operationKey: `native-field:${mirrorId}:${fieldId}:${artifactId}`,
      kind: GitHubSyncWorkKind.NativeFieldMutation,
      actorId: actor,
      payload: {
        customFieldId: fieldId,
        artifactId,
        action: NativeFieldAction.Value,
        projectMirrorId: mirrorId,
      },
    });
  });
  it("writes a deletion tombstone and queue intent inside the existing receipt transaction", async () => {
    h.db.customField.findFirst.mockResolvedValue(null);
    const original = vi.fn();
    const record = await githubNativeProjectFieldService.recordDefinitionWrite(
      org,
      actor,
      fieldId,
      original
    );
    await record?.(h.db as unknown as Prisma.TransactionClient, {
      id: fieldId,
    });
    expect(original).toHaveBeenCalledWith(h.db, { id: fieldId });
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          customFieldId: fieldId,
          projectMirror: { organizationId: org },
        },
        data: { deletedAt: expect.any(Date) },
      })
    );
    expect(original.mock.invocationCallOrder[0]).toBeLessThan(
      h.queue.enqueueLatest.mock.invocationCallOrder[0]
    );
  });
  it("hands an unmapped field's write back the caller's own recorder", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.db.$queryRaw.mockResolvedValue([]);
    const original = vi.fn();

    await expect(
      githubNativeProjectFieldService.recordDefinitionWrite(
        org,
        actor,
        fieldId,
        original
      )
    ).resolves.toBe(original);
    await expect(
      githubNativeProjectFieldService.recordDefinitionWrite(org, actor, fieldId)
    ).resolves.toBeUndefined();
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("pages native item values in bounded batches without reading Project scalar values", async () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({
      id: `01900000-0000-7000-8000-${(i + 100).toString(16).padStart(12, "0")}`,
      entityId: `01900000-0000-7000-8000-${(i + 200).toString(16).padStart(12, "0")}`,
    }));
    h.db.customFieldValue.findMany.mockResolvedValue(rows);
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Values)
    );
    expect(h.queue.enqueue).toHaveBeenCalledTimes(50);
    expect(h.db.customFieldValue.findMany.mock.calls[0][0]).toMatchObject({
      take: 50,
      where: { entityType: CustomFieldEntityType.Document },
    });
    expect(
      h.db.gitHubSyncRequest.updateMany.mock.calls.at(-1)?.[0].data.payload
    ).toMatchObject({ afterId: rows[49].id });
    expect(h.queue.settle).not.toHaveBeenCalled();
    h.db.customFieldValue.findMany.mockResolvedValue([]);
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Values, { afterId: rows[49].id })
    );
    expect(
      h.db.customFieldValue.findMany.mock.calls.at(-1)?.[0].where.id
    ).toEqual({ gt: rows[49].id });
    expect(h.queue.settle).toHaveBeenCalled();
  });
});

describe("creation-time original actor and latest definition ordering", () => {
  it("captures a second user's edit through the explicit Project attachment before a provider mapping exists", async () => {
    h.db.gitHubProjectFieldMirror.findMany.mockResolvedValue([]);
    await githubNativeProjectFieldService.enqueueValue(
      org,
      actor,
      fieldId,
      artifactId
    );
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({
          projectMirrorId: mirrorId,
          artifactId,
        }),
      })
    );
    expect(h.db.$queryRaw.mock.calls[0][0].join(" ")).toContain(
      "custom_field_settings"
    );
  });
  it("waits for an older in-flight CreateField to finish before publishing a newer definition", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "creation" });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Definition)
    );
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.FieldDefinitionPending,
      5
    );
  });
  it("preserves existing original-actor jobs during creation backfill", async () => {
    h.db.customFieldValue.findMany.mockResolvedValue([
      { id: fieldId, entityId: artifactId },
    ]);
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Values)
    );
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({ backfill: true, artifactId }),
      })
    );
  });
  it("does not replace an already queued provider value command with the creator's backfill actor", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({
      id: "other-actor-provider-intent",
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Value, { backfill: true })
    );
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not reattribute an already-confirmed value to the creator on backfill", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      confirmedValues: { ITEM: { number: 0 } },
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Value, { backfill: true })
    );
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
});

describe("explicit field reattachment", () => {
  it("reactivates only the selected Project mapping in the same durable attachment transaction", async () => {
    await githubNativeProjectFieldService.enqueueAttach(
      org,
      actor,
      fieldId,
      projectId
    );
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith({
      where: {
        projectMirrorId: mirrorId,
        customFieldId: fieldId,
        projectMirror: { organizationId: org },
      },
      data: { deletedAt: null },
    });
    expect(h.queue.enqueueLatest).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        payload: expect.objectContaining({
          projectMirrorId: mirrorId,
          action: NativeFieldAction.Definition,
        }),
      })
    );
  });
});

describe("provider-scoped creation backfill", () => {
  it("keeps one immutable backfill cursor for the specific created provider field", async () => {
    await githubNativeProjectFieldService.enqueueExistingValues(
      org,
      actor,
      fieldId,
      mirrorId,
      "F"
    );
    expect(h.queue.enqueue).toHaveBeenCalledWith(
      org,
      expect.objectContaining({
        actorId: actor,
        operationKey: `native-field:${mirrorId}:${fieldId}:${NativeFieldAction.Values}:F`,
        payload: expect.objectContaining({
          projectMirrorId: mirrorId,
          providerFieldId: "F",
        }),
      })
    );
    expect(h.queue.enqueueLatest).not.toHaveBeenCalled();
  });
  it("does not let an old creation backfill publish under a later field rebind", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      providerFieldId: "NEW",
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Values, { providerFieldId: "OLD" })
    );
    expect(h.db.customFieldValue.findMany).not.toHaveBeenCalled();
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not run a value backfill for a native-detached field", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      deletedAt: new Date(),
    });
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Values, { providerFieldId: "F" })
    );
    expect(h.db.customFieldValue.findMany).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("does not replace a still-pending human native value job with a backfill command", async () => {
    h.db.gitHubSyncRequest.findFirst.mockImplementation(({ where }) =>
      where.operationKey ? { id: "human-native-edit" } : null
    );
    await githubNativeProjectFieldService.execute(
      claim(NativeFieldAction.Value, { providerFieldId: "F", backfill: true })
    );
    expect(h.command).not.toHaveBeenCalled();
    expect(h.queue.settle).toHaveBeenCalled();
  });
});

describe("native field Project lock ordering", () => {
  it("takes the source Project advisory before claiming the native mutation row", async () => {
    await githubNativeProjectFieldService.execute(claim());
    expect(h.db.$executeRaw).toHaveBeenCalledOnce();
    expect(h.db.$executeRaw.mock.calls[0][1]).toBe(`github-project:${org}:P`);
    expect(h.db.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
      h.db.gitHubSyncRequest.updateMany.mock.invocationCallOrder[0]
    );
  });
});
