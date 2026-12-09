import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  buildEventIds,
  buildSessionChunk,
  type ChunkMeta,
  type ChunkSyncContext,
  createComputeTarget,
  ingestChunk,
  readPersistedChunkState,
} from "@/__tests__/utils/chunked-sync-test-helpers";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const EXTERNAL_SESSION_ID = "sess-fea-3788-chunked";
const SESSION_NAME = "FEA-3788 chunked session";
const BATCH_ID = "00000000-0000-4000-8000-000000000042";
const DATA_REVISION = 42;

function chunk(params: {
  eventIds: string[];
  chunk: ChunkMeta;
  dataRevision?: number;
}): Record<string, unknown> {
  return buildSessionChunk({
    externalSessionId: EXTERNAL_SESSION_ID,
    name: SESSION_NAME,
    eventIds: params.eventIds,
    chunk: params.chunk,
    dataRevision: params.dataRevision ?? DATA_REVISION,
  });
}

function apply(
  context: ChunkSyncContext,
  params: { eventIds: string[]; chunk: ChunkMeta; dataRevision?: number }
): Promise<string[]> {
  return ingestChunk(context, BATCH_ID, chunk(params));
}

async function readEventIdsAndRevision(
  context: ChunkSyncContext
): Promise<{ eventIds: string[]; dataRevision: number | null }> {
  const state = await readPersistedChunkState(
    context.computeTargetId,
    EXTERNAL_SESSION_ID
  );
  if (!state) {
    throw new Error("expected a persisted SessionDetail row");
  }
  return { eventIds: state.eventIds, dataRevision: state.dataRevision };
}

async function setup(): Promise<ChunkSyncContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "fea-3788"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

describeIfDb("chunked-session sync repair (FEA-3788, PRD-536 D3)", () => {
  it("repairs a half-committed chunked session on a subsequent full resync", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      const allEventIds = buildEventIds(6);
      const slice0 = allEventIds.slice(0, 2);
      const slice1 = allEventIds.slice(2, 4);
      const slice2 = allEventIds.slice(4, 6);

      await apply(context, { eventIds: slice0, chunk: { index: 0, total: 3 } });

      const afterPartial = await readEventIdsAndRevision(context);
      expect(afterPartial.eventIds).toEqual([...slice0].sort());
      expect(afterPartial.dataRevision).toBeNull();

      await apply(context, { eventIds: slice0, chunk: { index: 0, total: 3 } });
      await apply(context, { eventIds: slice1, chunk: { index: 1, total: 3 } });
      await apply(context, { eventIds: slice2, chunk: { index: 2, total: 3 } });

      const afterRepair = await readEventIdsAndRevision(context);
      expect(afterRepair.eventIds).toEqual([...allEventIds].sort());
      expect(afterRepair.dataRevision).toBe(DATA_REVISION);
    });
  });

  it("does not lose or double-write events when a complete chunk sequence lands in one pass", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      const allEventIds = buildEventIds(6);
      const slices = [
        allEventIds.slice(0, 2),
        allEventIds.slice(2, 4),
        allEventIds.slice(4, 6),
      ];
      for (const [index, slice] of slices.entries()) {
        await apply(context, {
          eventIds: slice,
          chunk: { index, total: slices.length },
        });
      }

      const persisted = await readEventIdsAndRevision(context);
      expect(persisted.eventIds).toEqual([...allEventIds].sort());
      expect(persisted.dataRevision).toBe(DATA_REVISION);
    });
  });

  it("re-fires the delete-replace when a NEW revision arrives chunked over a fully-synced older revision", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      const oldEventIds = ["old-a", "old-b", "old-c"];
      await apply(context, {
        eventIds: oldEventIds,
        chunk: { index: 0, total: 1 },
        dataRevision: DATA_REVISION - 1,
      });
      const afterOld = await readEventIdsAndRevision(context);
      expect(afterOld.eventIds).toEqual([...oldEventIds].sort());
      expect(afterOld.dataRevision).toBe(DATA_REVISION - 1);

      const newEventIds = buildEventIds(4);
      await apply(context, {
        eventIds: newEventIds.slice(0, 2),
        chunk: { index: 0, total: 2 },
      });
      const afterPartialNew = await readEventIdsAndRevision(context);
      expect(afterPartialNew.eventIds).toEqual(
        [...newEventIds.slice(0, 2)].sort()
      );
      expect(afterPartialNew.dataRevision).toBe(DATA_REVISION - 1);

      await apply(context, {
        eventIds: newEventIds.slice(0, 2),
        chunk: { index: 0, total: 2 },
      });
      await apply(context, {
        eventIds: newEventIds.slice(2, 4),
        chunk: { index: 1, total: 2 },
      });
      const afterRepair = await readEventIdsAndRevision(context);
      expect(afterRepair.eventIds).toEqual([...newEventIds].sort());
      expect(afterRepair.dataRevision).toBe(DATA_REVISION);
    });
  });
});
