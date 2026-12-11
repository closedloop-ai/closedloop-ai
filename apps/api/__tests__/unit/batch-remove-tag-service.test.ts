import {
  BATCH_ITEM_APPLIED_STATUS,
  BatchItemAppliedOutcome,
} from "@repo/api/src/types/batch-mutation-result";
import { TagEntityType } from "@repo/api/src/types/tag";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  queryRaw: vi.fn(),
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
  logError: vi.fn(),
}));

vi.mock("@repo/database", () => ({
  Prisma: {
    join: (values: unknown[], separator = ",") => ({
      sql: values.map(() => "?").join(separator),
      values,
    }),
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      sql: strings.join("?"),
      values,
    }),
  },
  withDb: mocks.withDb,
}));

vi.mock("@repo/observability/log", () => ({
  log: { error: mocks.logError, warn: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));

const labelReconciliation = vi.hoisted(() => ({
  reconcileLinkedPullRequestLabelsForArtifacts: vi.fn(),
}));

vi.mock(
  "@/lib/github/artifact-tag-label-reconciliation",
  () => labelReconciliation
);

import {
  BatchRemoveTagRefusal,
  batchRemoveTagService,
} from "@/app/tags/batch-remove-tag-service";
import {
  BATCH_TAG_REMOVE_UNRESOLVED_IDS_EVENT,
  batchTagRemoveUnresolvedIdsThrottle,
} from "@/app/tags/batch-tag-removal-telemetry";
import { FIXED_WINDOW_EMISSION_WINDOW_MS } from "@/lib/observability/fixed-window-emission-throttle";

const ORG_ID = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG_ID = "11111111-1111-4111-8111-111111111112";
const TAG_ID = "33333333-3333-4333-8333-333333333331";
const OTHER_TAG_ID = "33333333-3333-4333-8333-333333333332";
const CARRYING_A = "55555555-5555-4555-8555-555555555551";
const CARRYING_B = "55555555-5555-4555-8555-555555555552";
const BARE_C = "55555555-5555-4555-8555-555555555553";
const BARE_D = "55555555-5555-4555-8555-555555555554";
const FOREIGN_ARTIFACT = "55555555-5555-4555-8555-555555555555";
const DELETED_ARTIFACT = "55555555-5555-4555-8555-555555555556";
const MIXED_CASE_ARTIFACT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

const LOCK_TAG = "lock:tags";
const LOCK_ARTIFACTS = "lock:artifacts";
const DELETE = "delete:tag_artifacts";
const COMMIT = "tx:commit";
const RECONCILE = "reconcile:labels";

type FakeSql = { sql: string; values: unknown[] };

const rows = {
  artifacts: new Map<string, string>(),
  tags: new Map<string, string>(),
  tagged: new Map<string, Set<string>>(),
};

let steps: string[] = [];

function changed(id: string) {
  return {
    id,
    status: BATCH_ITEM_APPLIED_STATUS,
    outcome: BatchItemAppliedOutcome.Removed,
  };
}

function unchanged(id: string) {
  return {
    id,
    status: BATCH_ITEM_APPLIED_STATUS,
    outcome: BatchItemAppliedOutcome.NotPresent,
  };
}

function removePerItem(entityIds: string[]) {
  return batchRemoveTagService.removePerItem(
    TAG_ID,
    TagEntityType.Artifact,
    entityIds,
    ORG_ID
  );
}

async function okResult(entityIds: string[]) {
  const result = await removePerItem(entityIds);
  if (!result.ok) {
    throw new Error(`removePerItem was refused: ${result.error}`);
  }
  return result.value;
}

function stillCarryingTag(): string[] {
  return [...rows.tagged.entries()]
    .filter(([, tagIds]) => tagIds.has(TAG_ID))
    .map(([artifactId]) => artifactId)
    .sort();
}

function statements() {
  return mocks.queryRaw.mock.calls.map(([statement]) => statement as FakeSql);
}

function alarmEvents(): string[] {
  return mocks.logError.mock.calls.map(([event]) => event as string);
}

beforeEach(() => {
  vi.clearAllMocks();
  batchTagRemoveUnresolvedIdsThrottle.clear();
  steps = [];
  rows.artifacts = new Map([
    [CARRYING_A, ORG_ID],
    [CARRYING_B, ORG_ID],
    [BARE_C, ORG_ID],
    [BARE_D, ORG_ID],
    [FOREIGN_ARTIFACT, OTHER_ORG_ID],
  ]);
  rows.tags = new Map([[TAG_ID, ORG_ID]]);
  rows.tagged = new Map([
    [CARRYING_A, new Set([TAG_ID, OTHER_TAG_ID])],
    [CARRYING_B, new Set([TAG_ID])],
    [BARE_C, new Set([OTHER_TAG_ID])],
    [BARE_D, new Set<string>()],
  ]);
  labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts.mockImplementation(
    () => {
      steps.push(RECONCILE);
      return Promise.resolve();
    }
  );
  mocks.queryRaw.mockImplementation((statement: FakeSql) => {
    if (statement.sql.includes('FROM "tags"')) {
      steps.push(LOCK_TAG);
      const [tagId, organizationId] = statement.values as [string, string];
      return Promise.resolve(
        rows.tags.get(tagId) === organizationId ? [{ id: tagId }] : []
      );
    }
    if (statement.sql.includes('DELETE FROM "tag_artifacts"')) {
      steps.push(DELETE);
      const [tagId, joined] = statement.values as [string, FakeSql];
      const requestedIds = (joined.values as FakeSql[]).map(
        (row) => row.values[0] as string
      );
      const removed = requestedIds.filter((id) =>
        rows.tagged.get(id)?.delete(tagId)
      );
      return Promise.resolve(removed.map((id) => ({ artifactId: id })));
    }
    steps.push(LOCK_ARTIFACTS);
    const [joined, organizationId] = statement.values as [FakeSql, string];
    const requestedIds = (joined.values as FakeSql[]).map(
      (row) => row.values[0] as string
    );
    return Promise.resolve(
      requestedIds
        .filter((id) => rows.artifacts.get(id) === organizationId)
        .sort()
        .map((id) => ({ id }))
    );
  });
  mocks.withDb.tx.mockImplementation(
    async (handler: (tx: unknown) => Promise<unknown>) => {
      const result = await handler({ $queryRaw: mocks.queryRaw });
      steps.push(COMMIT);
      return result;
    }
  );
});

describe("batchRemoveTagService.removePerItem (ISS-10686)", () => {
  it("reports removed and not-present apart, and leaves the untouched rows tagged", async () => {
    const value = await okResult([CARRYING_B, BARE_C, CARRYING_A, BARE_D]);
    const items = Object.fromEntries(value.results);

    expect(items).toEqual({
      [CARRYING_B]: changed(CARRYING_B),
      [BARE_C]: unchanged(BARE_C),
      [CARRYING_A]: changed(CARRYING_A),
      [BARE_D]: unchanged(BARE_D),
    });
    const outcomes = [...value.results.values()].map(
      (item) => "outcome" in item && item.outcome
    );
    expect(
      outcomes.filter((outcome) => outcome === BatchItemAppliedOutcome.Removed)
    ).toHaveLength(2);
    expect(
      outcomes.filter(
        (outcome) => outcome === BatchItemAppliedOutcome.NotPresent
      )
    ).toHaveLength(2);
    expect(value.removedIds.slice().sort()).toEqual(
      [CARRYING_A, CARRYING_B].sort()
    );
    expect(stillCarryingTag()).toEqual([]);
    expect([...(rows.tagged.get(CARRYING_A) ?? [])]).toEqual([OTHER_TAG_ID]);
    expect([...(rows.tagged.get(BARE_C) ?? [])]).toEqual([OTHER_TAG_ID]);
  });

  it("collapses a duplicate id into one result and one delete", async () => {
    const value = await okResult([CARRYING_A, CARRYING_A, BARE_C]);

    expect([...value.results.keys()]).toEqual([CARRYING_A, BARE_C]);
    expect(value.removedIds).toEqual([CARRYING_A]);
    expect(steps.filter((step) => step === DELETE)).toHaveLength(1);
  });

  it("normalizes UUID case before dedupe, matching, and outcome classification", async () => {
    rows.artifacts.set(MIXED_CASE_ARTIFACT, ORG_ID);
    rows.tagged.set(MIXED_CASE_ARTIFACT, new Set([TAG_ID]));

    const value = await okResult([
      MIXED_CASE_ARTIFACT.toUpperCase(),
      MIXED_CASE_ARTIFACT,
    ]);

    expect([...value.results]).toEqual([
      [MIXED_CASE_ARTIFACT, changed(MIXED_CASE_ARTIFACT)],
    ]);
    expect(value.removedIds).toEqual([MIXED_CASE_ARTIFACT]);
    expect(steps.filter((step) => step === DELETE)).toHaveLength(1);
  });

  it("refuses the whole batch and raises the alarm when an id is not in the caller's org", async () => {
    await expect(
      removePerItem([CARRYING_A, FOREIGN_ARTIFACT, CARRYING_B])
    ).resolves.toEqual({
      ok: false,
      error: BatchRemoveTagRefusal.UnresolvedIds,
    });

    expect(alarmEvents()).toEqual([BATCH_TAG_REMOVE_UNRESOLVED_IDS_EVENT]);
    expect(mocks.logError).toHaveBeenCalledWith(
      BATCH_TAG_REMOVE_UNRESOLVED_IDS_EVENT,
      expect.objectContaining({
        organizationId: ORG_ID,
        unresolvedIdCount: 1,
        requestedIdCount: 3,
      })
    );
    await expect(
      removePerItem([CARRYING_A, FOREIGN_ARTIFACT, CARRYING_B])
    ).resolves.toEqual({
      ok: false,
      error: BatchRemoveTagRefusal.UnresolvedIds,
    });
    expect(alarmEvents()).toEqual([BATCH_TAG_REMOVE_UNRESOLVED_IDS_EVENT]);
    batchTagRemoveUnresolvedIdsThrottle.drainExpired(
      Date.now() + FIXED_WINDOW_EMISSION_WINDOW_MS * 2
    );
    expect(mocks.logError).toHaveBeenNthCalledWith(
      2,
      BATCH_TAG_REMOVE_UNRESOLVED_IDS_EVENT,
      expect.objectContaining({
        aggregated: true,
        flushedBy: "expiry",
        occurrences: 1,
        organizationId: ORG_ID,
      })
    );
    expect(steps).toEqual([
      LOCK_TAG,
      LOCK_ARTIFACTS,
      COMMIT,
      LOCK_TAG,
      LOCK_ARTIFACTS,
      COMMIT,
    ]);
    expect(stillCarryingTag()).toEqual([CARRYING_A, CARRYING_B].sort());
    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts
    ).not.toHaveBeenCalled();
  });

  it("refuses an id that exists in no org at all, without naming it", async () => {
    await expect(
      removePerItem([CARRYING_A, DELETED_ARTIFACT])
    ).resolves.toEqual({
      ok: false,
      error: BatchRemoveTagRefusal.UnresolvedIds,
    });

    const [, fields] = mocks.logError.mock.calls[0] as [
      string,
      Record<string, unknown>,
    ];
    expect(Object.values(fields)).not.toContain(DELETED_ARTIFACT);
    expect(stillCarryingTag()).toEqual([CARRYING_A, CARRYING_B].sort());
  });

  it("removes the tag from every id when they all resolve in the caller's org", async () => {
    const value = await okResult([CARRYING_A, CARRYING_B]);

    expect(value.removedIds).toEqual([CARRYING_A, CARRYING_B]);
    expect(stillCarryingTag()).toEqual([]);
    expect(alarmEvents()).toEqual([]);
  });

  it("refuses a tag outside the caller's org without reading or writing artifacts", async () => {
    rows.tags.set(TAG_ID, OTHER_ORG_ID);

    await expect(removePerItem([CARRYING_A])).resolves.toEqual({
      ok: false,
      error: BatchRemoveTagRefusal.TagNotFound,
    });
    expect(steps).toEqual([LOCK_TAG, COMMIT]);
    expect(stillCarryingTag()).toEqual([CARRYING_A, CARRYING_B].sort());
    expect(alarmEvents()).toEqual([]);
    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts
    ).not.toHaveBeenCalled();
  });

  it("decides and deletes inside ONE transaction, and reconciles labels only after it commits", async () => {
    await okResult([CARRYING_A, BARE_C]);

    expect(steps).toEqual([
      LOCK_TAG,
      LOCK_ARTIFACTS,
      DELETE,
      COMMIT,
      RECONCILE,
    ]);
    expect(mocks.withDb.tx).toHaveBeenCalledTimes(1);
    expect(mocks.withDb).not.toHaveBeenCalled();
  });

  it("records the receipt in the same transaction using only memberships actually removed", async () => {
    const receipt = vi.fn(() => {
      steps.push("receipt:activity");
      return Promise.resolve();
    });

    const result = await batchRemoveTagService.removePerItem(
      TAG_ID,
      TagEntityType.Artifact,
      [CARRYING_A, BARE_C],
      ORG_ID,
      receipt
    );

    expect(result.ok).toBe(true);
    expect(receipt).toHaveBeenCalledWith(
      expect.objectContaining({ $queryRaw: mocks.queryRaw }),
      [CARRYING_A],
      [CARRYING_A, BARE_C]
    );
    expect(steps).toEqual([
      LOCK_TAG,
      LOCK_ARTIFACTS,
      DELETE,
      "receipt:activity",
      COMMIT,
      RECONCILE,
    ]);
  });

  it("locks both the tag row and the artifact scope against deletion, in id order", async () => {
    await okResult([CARRYING_B, CARRYING_A]);

    const [tagLock, artifactLock] = statements();
    expect(tagLock.sql).toContain("FOR KEY SHARE");
    expect(artifactLock.sql).toContain("FOR KEY SHARE");
    expect(artifactLock.sql).toContain('ORDER BY "id" ASC');
  });

  it("reconciles linked PR labels once, over only memberships actually removed", async () => {
    await okResult([CARRYING_A, BARE_C]);

    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts
    ).toHaveBeenCalledTimes(1);
    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts
    ).toHaveBeenCalledWith({
      organizationId: ORG_ID,
      artifactIds: [CARRYING_A],
    });
  });

  it("skips linked PR label reconciliation when every membership was already absent", async () => {
    await okResult([BARE_C, BARE_D]);

    expect(
      labelReconciliation.reconcileLinkedPullRequestLabelsForArtifacts
    ).not.toHaveBeenCalled();
  });

  it("deletes in ONE statement scoped to the tag and the requested ids", async () => {
    await okResult([CARRYING_A, CARRYING_B]);

    const deleteStatement = statements().find((statement) =>
      statement.sql.includes('DELETE FROM "tag_artifacts"')
    );
    expect(deleteStatement?.sql).toContain('RETURNING "artifact_id"');
    expect(deleteStatement?.sql).toContain('"tag_id" = ');
    expect(deleteStatement?.values[0]).toBe(TAG_ID);
  });
});
