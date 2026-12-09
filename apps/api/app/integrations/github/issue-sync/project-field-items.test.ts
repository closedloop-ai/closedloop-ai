import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
} from "@repo/api/src/types/custom-field";
import { GitHubProjectCustomFieldType } from "@repo/api/src/types/github-issue-sync";
import { Result } from "@repo/api/src/types/result";
import type {
  GitHubProjectFieldMirror,
  GitHubSyncRequest,
} from "@repo/database";
import type { GitHubIssueProjectDetail } from "@repo/github/issue-projects";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";

const h = vi.hoisted(() => ({
  depth: 0,
  db: {
    customFieldSetting: { findFirst: vi.fn() },
    customFieldValue: { createMany: vi.fn(), findMany: vi.fn() },
    gitHubIssueMirror: { findMany: vi.fn() },
    gitHubSyncRequest: { updateMany: vi.fn() },
    gitHubProjectFieldMirror: {
      updateMany: vi.fn(),
      findFirstOrThrow: vi.fn(),
      update: vi.fn(),
    },
    gitHubProjectMirror: { findFirst: vi.fn(), updateMany: vi.fn() },
    $queryRaw: vi.fn(),
  },
  attach: vi.fn(),
  detach: vi.fn(),
  setValue: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@repo/database", () => ({
  GitHubInstallationStatus: { ACTIVE: "ACTIVE" },
  Prisma: {
    DbNull: null,
    join: (values: unknown[]) => values,
    sql: (...values: unknown[]) => values,
  },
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
vi.mock("@/app/custom-fields/values-service", () => ({
  customFieldValuesService: {
    attachField: h.attach,
    detachField: h.detach,
    setValueForEntityInTransaction: h.setValue,
  },
}));
vi.mock("./request-queue", () => ({
  githubSyncRequestQueue: { refreshBeforeWrite: h.refresh },
}));

import type { Context } from "./project-field-context";
import { importValues, selectChangedItems } from "./project-field-items";

const org = "01900000-0000-7000-8000-000000000001";
const artifactId = "01900000-0000-7000-8000-000000000002";
const definition = {
  name: "Estimate",
  dataType: GitHubProjectCustomFieldType.Number,
  configuration: {},
};
const done = { hasNextPage: false, endCursor: null };
function item(
  index: number,
  value: number
): GitHubIssueProjectDetail["items"]["nodes"][number] {
  return {
    id: `item${index}`,
    type: "ISSUE",
    isArchived: false,
    content: { __typename: "Issue", id: `issue${index}` },
    fieldValues: {
      nodes: [
        {
          __typename: "ProjectV2ItemFieldNumberValue",
          field: { id: "F" },
          number: value,
        },
      ],
      pageInfo: done,
    },
  };
}
function mapping(): GitHubProjectFieldMirror {
  return {
    id: "mapping",
    projectMirrorId: "project-mirror",
    customFieldId: "field",
    providerFieldId: "F",
    namePrefix: "",
    confirmedValues: {},
    itemArtifactIds: {},
    enumOptionIds: {},
    confirmedDefinition: definition,
    deletedAt: null,
  } as unknown as GitHubProjectFieldMirror;
}
const field = {
  id: "field",
  fieldType: CustomFieldType.Number,
} as CustomFieldWithOptions;
const claim = {
  id: "job",
  organizationId: org,
  claimGeneration: 1,
  claimedAt: new Date(),
} as GitHubSyncRequest;
const context = {
  mirror: {
    id: "project-mirror",
    organizationId: org,
    projectId: "secondary-project",
  },
} as Context;
beforeEach(() => {
  h.depth = 0;
  h.refresh.mockResolvedValue(true);
  h.db.gitHubIssueMirror.findMany.mockResolvedValue([]);
  h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubProjectFieldMirror.updateMany.mockResolvedValue({ count: 1 });
  h.db.gitHubProjectFieldMirror.findFirstOrThrow.mockResolvedValue(mapping());
  h.db.customFieldValue.findMany.mockResolvedValue([]);
  h.db.gitHubProjectMirror.findFirst.mockResolvedValue({
    conflict: { name: { local: "Native", remote: "GitHub" } },
  });
  h.attach.mockImplementation(() => {
    if (h.depth !== 0) {
      throw new Error("Field attachment must be outermost");
    }
  });
  h.setValue.mockResolvedValue(Result.ok({}));
});
describe("bounded changed Project item selection", () => {
  it("scans 1,000 unchanged item receipts without any item database query", async () => {
    const items = Array.from({ length: 1000 }, (_, i) => item(i, i));
    const mirror = mapping();
    mirror.confirmedValues = Object.fromEntries(
      items.map((row, i) => [row.id, { number: i }])
    );
    mirror.itemArtifactIds = Object.fromEntries(
      items.map((row) => [row.id, artifactId])
    );
    const result = await selectChangedItems(org, mirror, definition, items, 0);
    expect(result).toMatchObject({
      ok: true,
      selected: [],
      nextOffset: 1000,
      total: 1000,
    });
    expect(h.db.gitHubIssueMirror.findMany).not.toHaveBeenCalled();
    expect(h.db.customFieldValue.findMany).not.toHaveBeenCalled();
    expect(h.attach).not.toHaveBeenCalled();
  });
  it("checkpoints after four changed mapped ISSs and retains later items", async () => {
    const items = Array.from({ length: 10 }, (_, i) => item(i, i));
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
      where.nodeId.in.map((nodeId: string) => ({ nodeId, artifactId }))
    );
    const first = await selectChangedItems(
      org,
      mapping(),
      definition,
      items,
      0
    );
    expect(first).toMatchObject({ ok: true, nextOffset: 4 });
    if (!first.ok) {
      throw new Error(first.reason);
    }
    expect(first.selected.map((row) => row.item.id)).toEqual([
      "item0",
      "item1",
      "item2",
      "item3",
    ]);
    const second = await selectChangedItems(
      org,
      mapping(),
      definition,
      items,
      first.nextOffset
    );
    expect(second).toMatchObject({ ok: true, nextOffset: 8 });
    expect(
      h.db.gitHubIssueMirror.findMany.mock.calls[0][0].where
    ).toMatchObject({
      organizationId: org,
      artifact: { organizationId: org },
      AND: [sourceVisibleIssueMirrorWhere(org)],
    });
  });
  it("does not map a changed item to an ISS whose source access was lost", async () => {
    const mirrors = [
      { nodeId: "issue0", artifactId, sourceAccessLostAt: null },
      {
        nodeId: "issue1",
        artifactId: "hidden",
        sourceAccessLostAt: new Date(),
      },
    ];
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
      mirrors.filter(
        (row) =>
          where.nodeId.in.includes(row.nodeId) && sourceVisible(where, row)
      )
    );
    const result = await selectChangedItems(
      org,
      mapping(),
      definition,
      [item(0, 0), item(1, 1)],
      0
    );
    expect(result).toMatchObject({ ok: true, nextOffset: 2 });
    if (!result.ok) {
      throw new Error(result.reason);
    }
    expect(result.selected.map((row) => row.artifactId)).toEqual([artifactId]);
  });
  it("handles 1,001 out-of-scope source items in three bounded lookups without creating ISSs", async () => {
    h.db.gitHubIssueMirror.findMany.mockResolvedValue([]);
    const result = await selectChangedItems(
      org,
      mapping(),
      definition,
      Array.from({ length: 1001 }, (_, i) => item(i, 0)),
      0
    );
    expect(result).toMatchObject({ ok: true, selected: [], nextOffset: 1001 });
    expect(h.db.gitHubIssueMirror.findMany).toHaveBeenCalledTimes(3);
    for (const [input] of h.db.gitHubIssueMirror.findMany.mock.calls) {
      expect(input.where.nodeId.in.length).toBeLessThanOrEqual(500);
    }
  });
  it("revisits only changed values; empty and zero receipts are not missing", async () => {
    const mirror = mapping();
    mirror.confirmedValues = { item0: { number: 0 }, item1: { number: 1 } };
    mirror.itemArtifactIds = { item0: artifactId, item1: artifactId };
    h.db.gitHubIssueMirror.findMany.mockResolvedValue([
      { nodeId: "issue1", artifactId },
    ]);
    const result = await selectChangedItems(
      org,
      mirror,
      definition,
      [item(0, 0), item(1, 2)],
      0
    );
    expect(result).toMatchObject({
      ok: true,
      selected: [{ item: { id: "item1" } }],
    });
    expect(
      h.db.gitHubIssueMirror.findMany.mock.calls[0][0].where.nodeId.in
    ).toEqual(["issue1"]);
  });
  it("recovers removed item ownership without guessing an ISS", async () => {
    const mirror = mapping();
    mirror.itemArtifactIds = { gone: artifactId };
    mirror.confirmedValues = { gone: { number: 2 } };
    h.db.gitHubIssueMirror.findMany.mockResolvedValue([{ artifactId }]);
    expect(
      await selectChangedItems(org, mirror, definition, [], 0)
    ).toMatchObject({
      ok: true,
      selected: [{ item: { id: "gone" }, artifactId, removed: true }],
      nextOffset: 1,
    });
    mirror.confirmedValues = { gone: null };
    expect(
      await selectChangedItems(org, mirror, definition, [], 0)
    ).toMatchObject({ ok: true, selected: [], nextOffset: 1 });
  });
  it("does not clear a removed item's field on an ISS whose source access was lost", async () => {
    const mirror = mapping();
    mirror.itemArtifactIds = { gone: artifactId };
    mirror.confirmedValues = { gone: { number: 2 } };
    const mirrors = [{ artifactId, sourceAccessLostAt: new Date() }];
    h.db.gitHubIssueMirror.findMany.mockImplementation(({ where }) =>
      mirrors.filter(
        (row) =>
          where.artifactId.in.includes(row.artifactId) &&
          sourceVisible(where, row)
      )
    );
    expect(
      await selectChangedItems(org, mirror, definition, [], 0)
    ).toMatchObject({ ok: true, selected: [], nextOffset: 1 });
  });
  it("does not clear a field when another current Project item owns the same ISS", async () => {
    const mirror = mapping();
    mirror.itemArtifactIds = { gone: artifactId, item0: artifactId };
    mirror.confirmedValues = { gone: { number: 2 }, item0: { number: 0 } };
    expect(
      await selectChangedItems(org, mirror, definition, [item(0, 0)], 0)
    ).toMatchObject({ ok: true, selected: [], total: 1 });
  });
});
describe("native Project item projection", () => {
  it("explicitly attaches a secondary-Project field to the existing ISS and writes only Document value", async () => {
    const result = await importValues(
      claim,
      context,
      mapping(),
      field,
      definition,
      [{ item: item(0, 0), artifactId }]
    );
    expect(result).toMatchObject({ ok: true });
    expect(h.attach).toHaveBeenCalledWith(
      "field",
      CustomFieldEntityType.Document,
      artifactId,
      org,
      { customFieldId: "field", sortOrder: 0 }
    );
    expect(h.setValue).toHaveBeenCalledWith(
      h.db,
      "field",
      CustomFieldEntityType.Document,
      artifactId,
      org,
      0
    );
    expect(
      h.db.gitHubProjectFieldMirror.update.mock.calls[0][0].data
    ).toMatchObject({
      confirmedValues: { item0: { number: 0 } },
      itemArtifactIds: { item0: artifactId },
    });
    expect(
      h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data.conflict
    ).toMatchObject({ name: { local: "Native", remote: "GitHub" } });
  });
  it("preserves concurrent local and source edits as a labeled conflict", async () => {
    const mirror = mapping();
    mirror.confirmedValues = { item0: { number: 1 } };
    h.db.gitHubProjectFieldMirror.findFirstOrThrow.mockResolvedValue(mirror);
    h.db.customFieldValue.findMany.mockResolvedValue([
      { entityId: artifactId, numberValue: 2 },
    ]);
    expect(
      await importValues(claim, context, mirror, field, definition, [
        { item: item(0, 3), artifactId },
      ])
    ).toMatchObject({ ok: true });
    expect(h.setValue).not.toHaveBeenCalled();
    expect(
      h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data.conflict[
        "customField:F:item0"
      ]
    ).toEqual({
      local: { number: 2 },
      remote: { number: 3 },
      label: "Estimate",
    });
  });
  it("preserves a pending local value when source has not changed", async () => {
    const mirror = mapping();
    mirror.confirmedValues = { item0: { number: 1 } };
    h.db.gitHubProjectFieldMirror.findFirstOrThrow.mockResolvedValue(mirror);
    h.db.customFieldValue.findMany.mockResolvedValue([
      { entityId: artifactId, numberValue: 2 },
    ]);
    expect(
      await importValues(claim, context, mirror, field, definition, [
        { item: item(0, 1), artifactId },
      ])
    ).toMatchObject({ ok: true, pendingLocal: true });
    expect(h.setValue).not.toHaveBeenCalled();
  });
  it("clears an unchanged removed source value and detaches only its Document setting", async () => {
    const mirror = mapping();
    mirror.confirmedValues = { item0: { number: 1 } };
    h.db.gitHubProjectFieldMirror.findFirstOrThrow.mockResolvedValue(mirror);
    h.db.customFieldValue.findMany.mockResolvedValue([
      { entityId: artifactId, numberValue: 1 },
    ]);
    const removed = {
      ...item(0, 0),
      fieldValues: { nodes: [], pageInfo: done },
    };
    await importValues(claim, context, mirror, field, definition, [
      { item: removed, artifactId, removed: true },
    ]);
    expect(h.attach).not.toHaveBeenCalled();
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
  it("preserves a locally edited value after source membership deletion", async () => {
    const mirror = mapping();
    mirror.confirmedValues = { item0: { number: 1 } };
    h.db.gitHubProjectFieldMirror.findFirstOrThrow.mockResolvedValue(mirror);
    h.db.customFieldValue.findMany.mockResolvedValue([
      { entityId: artifactId, numberValue: 2 },
    ]);
    await importValues(claim, context, mirror, field, definition, [
      {
        item: { ...item(0, 0), fieldValues: { nodes: [], pageInfo: done } },
        artifactId,
        removed: true,
      },
    ]);
    expect(h.setValue).not.toHaveBeenCalled();
    expect(h.detach).not.toHaveBeenCalled();
    expect(
      h.db.gitHubProjectMirror.updateMany.mock.calls[0][0].data.conflict[
        "customField:F:item0"
      ]
    ).toMatchObject({
      local: { number: 2 },
      remote: null,
      reason: "project_item_removed",
    });
  });
  it("rejects a superseded source claim before reading or writing native values", async () => {
    h.db.gitHubSyncRequest.updateMany.mockResolvedValue({ count: 0 });
    h.db.customFieldSetting.findFirst.mockResolvedValue({
      id: "already-attached",
    });
    expect(
      await importValues(claim, context, mapping(), field, definition, [
        { item: item(0, 0), artifactId },
      ])
    ).toMatchObject({ ok: false, reason: "source_claim_superseded" });
    expect(h.db.customFieldValue.findMany).not.toHaveBeenCalled();
    expect(h.setValue).not.toHaveBeenCalled();
  });
});

function sourceVisible(
  where: { AND?: { sourceAccessLostAt?: null }[] },
  row: { sourceAccessLostAt: Date | null }
) {
  const requiresAccess = (where.AND ?? []).some((clause) =>
    Object.hasOwn(clause, "sourceAccessLostAt")
  );
  return !(requiresAccess && row.sourceAccessLostAt);
}
