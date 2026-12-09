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
import type { GitHubSyncRequest } from "@repo/database";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  db: {
    gitHubIssueSyncConfig: { findFirst: vi.fn() },
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubSyncRequest: { findFirst: vi.fn(), updateMany: vi.fn() },
    gitHubProjectFieldMirror: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
    user: { findFirst: vi.fn() },
    $queryRaw: vi.fn(),
    $executeRaw: vi.fn(),
  },
  options: {
    updateEnumOption: vi.fn(),
    createEnumOption: vi.fn(),
    reorderEnumOptions: vi.fn(),
  },
  fields: {
    findById: vi.fn(),
    createField: vi.fn(),
    updateField: vi.fn(),
    deleteField: vi.fn(),
  },
  items: {
    selectChangedItems: vi.fn(),
    importValues: vi.fn(),
    ensureAttachment: vi.fn(),
    lockClaim: vi.fn(),
    lockMapping: vi.fn(),
    persistConflicts: vi.fn(),
  },
  queue: { reschedule: vi.fn(), settle: vi.fn(), refreshBeforeWrite: vi.fn() },
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: { JsonNull: null, DbNull: null },
  withDb: Object.assign((fn: (db: typeof h.db) => unknown) => fn(h.db), {
    tx: (fn: (db: typeof h.db) => unknown) => fn(h.db),
  }),
}));
vi.mock("@/app/custom-fields/service", () => ({
  customFieldsService: h.fields,
}));
vi.mock("@/app/custom-fields/enum-options-service", () => ({
  ENUM_OPTION_UPDATE_TX_OPTIONS: { timeout: 30_000 },
  enumOptionsService: h.options,
}));
vi.mock("./project-field-items", () => ({
  ...h.items,
  conflictKey: (id: string, item?: string) =>
    `customField:${id}${item ? `:${item}` : ""}`,
}));
vi.mock("./request-queue", () => ({ githubSyncRequestQueue: h.queue }));

import {
  applyDefinition,
  githubProjectFieldSourceService,
} from "./project-field-source-service";
import { projectOperationMarker } from "./project-mutation-service";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

const org = "01900000-0000-7000-8000-000000000001",
  projectId = "01900000-0000-7000-8000-000000000002",
  mirrorId = "01900000-0000-7000-8000-000000000003",
  actor = "01900000-0000-7000-8000-000000000004",
  fieldId = "01900000-0000-7000-8000-000000000005";
const done: { hasNextPage: boolean; endCursor: string | null } = {
  hasNextPage: false,
  endCursor: null,
};
const definition = {
  name: "Estimate",
  dataType: GitHubProjectCustomFieldType.Number,
  configuration: {},
};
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
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
      ],
      pageInfo: done,
    },
    items: { nodes: [], pageInfo: done },
  };
}
function mirror() {
  return {
    id: mirrorId,
    organizationId: org,
    projectId,
    nodeId: "P",
    project: {
      id: projectId,
      name: "Delivery",
      slug: "delivery",
      organizationId: org,
    },
    source: source(),
    conflict: {},
  };
}
function mapping() {
  return {
    id: "mapping",
    projectMirrorId: mirrorId,
    providerFieldId: "F",
    customFieldId: fieldId,
    namePrefix: "Delivery / ",
    confirmedDefinition: definition,
    confirmedValues: {},
    enumOptionIds: {},
    itemArtifactIds: {},
    deletedAt: null,
  };
}
function claim(payload: object = {}): GitHubSyncRequest {
  return {
    id: "job",
    organizationId: org,
    claimGeneration: 1,
    claimedAt: new Date(),
    payload: { projectMirrorId: mirrorId, ...payload },
    subjectKey: "project-fields",
    operationKey: "project-fields",
    kind: GitHubSyncWorkKind.ProjectFields,
    actorId: actor,
    attempts: 0,
    nextAttemptAt: new Date(),
    lastError: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}
beforeEach(() => {
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubIssueSyncConfig.findFirst.mockResolvedValue({
    configuredById: actor,
  });
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue(mirror());
  h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(mapping());
  h.db.gitHubProjectFieldMirror.findMany.mockResolvedValue([]);
  h.db.gitHubProjectFieldMirror.update.mockImplementation(({ data }) => ({
    ...mapping(),
    ...data,
  }));
  h.items.lockClaim.mockResolvedValue(true);
  h.items.lockMapping.mockImplementation((_db, row) => row);
  h.queue.refreshBeforeWrite.mockResolvedValue(true);
  h.items.selectChangedItems.mockResolvedValue({
    ok: true,
    selected: [],
    nextOffset: 0,
    total: 0,
  });
  h.items.importValues.mockResolvedValue({ ok: true, pendingLocal: false });
  h.fields.findById.mockResolvedValue({
    id: fieldId,
    name: "Delivery / Estimate",
    fieldType: CustomFieldType.Number,
    enumOptions: [],
  });
});
describe("Project custom field source jobs", () => {
  it("requires a fully paged snapshot before creating native definitions", async () => {
    const row = mirror();
    row.source.fields.pageInfo = { hasNextPage: true, endCursor: "more" };
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(row);
    await githubProjectFieldSourceService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectFieldSnapshotIncomplete,
      30
    );
    expect(h.fields.createField).not.toHaveBeenCalled();
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("also requires completed per-item field values", async () => {
    const row = mirror();
    Object.assign(row.source.items, {
      nodes: [
        {
          id: "item",
          type: "ISSUE",
          isArchived: false,
          content: { __typename: "Issue", id: "I" },
          fieldValues: {
            nodes: [],
            pageInfo: { hasNextPage: true, endCursor: "values" },
          },
        },
      ],
    });
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(row);
    await githubProjectFieldSourceService.execute(claim());
    expect(h.queue.reschedule).toHaveBeenCalledWith(
      expect.anything(),
      GitHubSyncRequestReason.ProjectFieldSnapshotIncomplete,
      30
    );
  });
  it("scopes the source Project to an active same-organization installation", async () => {
    await githubProjectFieldSourceService.execute(claim());
    expect(
      h.db.gitHubProjectMirror.findFirst.mock.calls[0][0].where
    ).toMatchObject({
      organizationId: org,
      project: { organizationId: org },
      installation: { organizationId: org, status: "ACTIVE" },
    });
  });
  it("attaches the existing field to Project schema then checkpoints instead of claiming global completion", async () => {
    await githubProjectFieldSourceService.execute(claim());
    expect(h.items.ensureAttachment).toHaveBeenCalledWith(
      expect.anything(),
      fieldId,
      CustomFieldEntityType.Project,
      projectId,
      0
    );
    expect(
      h.db.gitHubSyncRequest.updateMany.mock.calls[0][0].data.payload
    ).toMatchObject({ fieldIndex: 1, itemOffset: 0 });
    expect(h.queue.settle).not.toHaveBeenCalled();
  });
  it("keeps native local deletion tombstones instead of recreating fields", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
      ...mapping(),
      deletedAt: new Date(),
    });
    await githubProjectFieldSourceService.execute(claim());
    expect(h.fields.createField).not.toHaveBeenCalled();
    expect(h.items.importValues).not.toHaveBeenCalled();
  });
  it("does not touch fields after its generation is superseded", async () => {
    h.queue.refreshBeforeWrite.mockResolvedValue(false);
    await githubProjectFieldSourceService.execute(claim());
    expect(h.fields.updateField).not.toHaveBeenCalled();
    expect(h.items.importValues).not.toHaveBeenCalled();
  });
  it("keeps Pending while an outbound field request still exists", async () => {
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({ id: "outbound" });
    await githubProjectFieldSourceService.execute(claim({ fieldIndex: 1 }));
    expect(h.db.gitHubProjectMirror.updateMany).toHaveBeenCalledWith({
      where: { id: mirrorId, organizationId: org },
      data: { state: GitHubIssueSyncState.Pending },
    });
    expect(h.queue.settle).toHaveBeenCalled();
  });
  it("keeps core and field conflict state while source completion settles only its own job", async () => {
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
      ...mirror(),
      conflict: { name: { local: "Native", remote: "GitHub" } },
    });
    await githubProjectFieldSourceService.execute(claim({ fieldIndex: 1 }));
    expect(h.db.gitHubProjectMirror.updateMany).toHaveBeenCalledWith({
      where: { id: mirrorId, organizationId: org },
      data: { state: GitHubIssueSyncState.Conflict },
    });
  });
  it("creates distinct Project-scoped field names and attaches item schema to Project plus Document", async () => {
    h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue(null);
    h.fields.createField.mockResolvedValue({ id: fieldId, enumOptions: [] });
    h.db.gitHubProjectFieldMirror.create.mockResolvedValue(mapping());
    await githubProjectFieldSourceService.execute(claim());
    expect(h.fields.createField).toHaveBeenCalledWith(
      org,
      actor,
      expect.objectContaining({
        name: "Delivery (delivery) / Estimate",
        entityTypes: [
          CustomFieldEntityType.Project,
          CustomFieldEntityType.Document,
        ],
      })
    );
  });
  it("adopts a pending field creation by operation receipt and reuses its native field", async () => {
    const marker = projectOperationMarker({
      organizationId: org,
      operationKey: "create-field",
    });
    const observed = mirror();
    observed.source.fields.nodes[0].name = marker;
    h.db.gitHubProjectMirror.findFirst.mockResolvedValue(observed);
    h.db.gitHubProjectFieldMirror.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    h.db.user.findFirst.mockResolvedValue({ id: actor });
    h.db.gitHubSyncRequest.findFirst.mockResolvedValue({
      organizationId: org,
      operationKey: "create-field",
      actorId: actor,
      payload: {
        command: {
          kind: GitHubProjectCommandKind.CreateField,
          projectId,
          nativeFieldId: fieldId,
          name: "Estimate",
          dataType: GitHubProjectCustomFieldType.Number,
        },
      },
    });
    h.db.gitHubProjectFieldMirror.create.mockResolvedValue(mapping());
    await githubProjectFieldSourceService.execute(claim());
    expect(h.fields.createField).not.toHaveBeenCalled();
    expect(
      h.db.gitHubProjectFieldMirror.create.mock.calls[0][0].data
    ).toMatchObject({
      customFieldId: fieldId,
      confirmedDefinition: definition,
    });
  });
  it("source field deletion preserves a locally edited definition as a deletion conflict", async () => {
    const row = mapping();
    h.db.gitHubProjectFieldMirror.findMany.mockResolvedValue([
      { ...row, providerFieldId: "gone" },
    ]);
    h.fields.findById.mockResolvedValue({
      id: fieldId,
      name: "Delivery / Local name",
      fieldType: CustomFieldType.Number,
      enumOptions: [],
    });
    await githubProjectFieldSourceService.execute(claim({ fieldIndex: 1 }));
    expect(h.fields.deleteField).not.toHaveBeenCalled();
    expect(h.items.persistConflicts).toHaveBeenCalledWith(
      h.db,
      expect.anything(),
      expect.objectContaining({
        "customField:gone": expect.objectContaining({ remote: null }),
      })
    );
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { confirmedDefinition: null } })
    );
  });
  it.each([
    {
      case: "a Teal option GitHub cannot represent",
      option: { color: CustomFieldOptionColor.Teal, enabled: true },
    },
    {
      case: "a disabled mapped option",
      option: { color: CustomFieldOptionColor.Blue, enabled: false },
    },
  ])(
    "records $case as a field conflict and advances to the next field",
    async ({ option }) => {
      const stage = {
        name: "Stage",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        configuration: {
          singleSelectOptions: [
            { id: "sourceA", name: "A", color: "BLUE", description: "" },
          ],
        },
      };
      h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
        ...mirror(),
        source: {
          ...source(),
          fields: {
            nodes: [
              {
                __typename: "ProjectV2SingleSelectField",
                id: "F",
                name: "Stage",
                dataType: GitHubProjectCustomFieldType.SingleSelect,
                options: stage.configuration.singleSelectOptions,
              },
            ],
            pageInfo: done,
          },
        },
      });
      h.db.gitHubProjectFieldMirror.findFirst.mockResolvedValue({
        ...mapping(),
        confirmedDefinition: stage,
        enumOptionIds: { sourceA: "nativeA" },
      });
      h.fields.findById.mockResolvedValue({
        id: fieldId,
        name: "Delivery / Stage",
        fieldType: CustomFieldType.Enum,
        enumOptions: [{ id: "nativeA", name: "A", sortOrder: 0, ...option }],
      });
      await githubProjectFieldSourceService.execute(claim());
      expect(h.items.persistConflicts).toHaveBeenCalledWith(
        h.db,
        expect.anything(),
        {
          "customField:F": {
            local: { name: "Delivery / Stage" },
            remote: expect.objectContaining({ name: "Stage" }),
            label: "Stage",
          },
        }
      );
      expect(h.fields.updateField).not.toHaveBeenCalled();
      expect(h.options.updateEnumOption).not.toHaveBeenCalled();
      expect(
        h.db.gitHubSyncRequest.updateMany.mock.calls.at(-1)?.[0].data.payload
      ).toMatchObject({ fieldIndex: 1, itemOffset: 0 });
      expect(h.queue.reschedule).not.toHaveBeenCalled();
    }
  );
  it("retiring an old provider field identity never deletes the native field reused by its replacement", async () => {
    h.db.gitHubProjectFieldMirror.findMany.mockResolvedValue([
      { ...mapping(), id: "old", providerFieldId: "gone" },
      mapping(),
    ]);
    await githubProjectFieldSourceService.execute(claim({ fieldIndex: 1 }));
    expect(h.fields.deleteField).not.toHaveBeenCalled();
    expect(h.db.gitHubProjectFieldMirror.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: "old", projectMirror: { organizationId: org } },
        data: expect.objectContaining({ deletedAt: expect.any(Date) }),
      })
    );
  });
});

describe("Project option identity and native uniqueness", () => {
  it("swaps two source option names without unique-name collisions or changing their IDs", async () => {
    const field = {
      id: "field",
      name: "Stage",
      fieldType: CustomFieldType.Enum,
      enumOptions: [
        {
          id: "nativeA",
          name: "A",
          color: "blue",
          enabled: true,
          sortOrder: 0,
        },
        {
          id: "nativeB",
          name: "B",
          color: "blue",
          enabled: true,
          sortOrder: 1,
        },
      ],
    };
    h.options.updateEnumOption.mockImplementation((id, _field, _org, input) => {
      if (
        field.enumOptions.some(
          (option) => option.id !== id && option.name === input.name
        )
      ) {
        throw new Error("Unique name violation");
      }
      return {
        ...field.enumOptions.find((option) => option.id === id),
        ...input,
      };
    });
    await applyDefinition(
      org,
      field as never,
      "",
      {
        name: "Stage",
        dataType: GitHubProjectCustomFieldType.SingleSelect,
        configuration: {
          singleSelectOptions: [
            { id: "sourceA", name: "B", color: "BLUE", description: "" },
            { id: "sourceB", name: "A", color: "BLUE", description: "" },
          ],
        },
      },
      { sourceA: "nativeA", sourceB: "nativeB" }
    );
    expect(h.options.createEnumOption).not.toHaveBeenCalled();
    expect(h.options.updateEnumOption).toHaveBeenCalledWith(
      "nativeA",
      "field",
      org,
      { name: "B", color: "blue", enabled: true }
    );
    expect(h.options.updateEnumOption).toHaveBeenCalledWith(
      "nativeB",
      "field",
      org,
      { name: "A", color: "blue", enabled: true }
    );
  });
});
