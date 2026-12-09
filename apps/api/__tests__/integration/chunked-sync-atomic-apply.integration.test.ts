import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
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

const EXTERNAL_SESSION_ID = "sess-fea-3474-atomic";
const SESSION_NAME = "FEA-3474 atomic chunked session";
const BATCH_ID = "00000000-0000-4000-8000-000000000474";
const REVISION_A = 10;
const REVISION_B = 11;

type SessionPayloadParams = {
  eventIds: string[];
  chunk?: ChunkMeta | null;
  dataRevision?: number | null;
};

function chunk(params: SessionPayloadParams): Record<string, unknown> {
  return buildSessionChunk({
    externalSessionId: EXTERNAL_SESSION_ID,
    name: SESSION_NAME,
    ...params,
  });
}

function apply(
  context: ChunkSyncContext,
  params: SessionPayloadParams,
  envelope: { wantsAcceptedSessionIds?: boolean } = {}
): Promise<string[]> {
  return ingestChunk(context, BATCH_ID, chunk(params), envelope);
}

function readState(context: ChunkSyncContext) {
  return readPersistedChunkState(context.computeTargetId, EXTERNAL_SESSION_ID);
}

async function setup(): Promise<ChunkSyncContext> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(
    organizationId,
    user.id,
    "fea-3474"
  );
  return { organizationId, userId: user.id, computeTargetId };
}

describeIfDb("atomic chunked-session apply (FEA-3474, PRD-536 D3)", () => {
  it("does not commit the revision until the last chunk of the SAME sequence lands (partial sequence persists nothing final)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["a0", "a1"],
        chunk: { index: 0, total: 3 },
        dataRevision: REVISION_A,
      });

      const afterPartial = await readState(context);
      expect(afterPartial?.eventIds).toEqual(["a0", "a1"]);
      expect(afterPartial?.dataRevision).toBeNull();
      expect(afterPartial?.pendingChunkRevision).toBe(REVISION_A);
      expect(afterPartial?.pendingChunkTotal).toBe(3);
      expect(afterPartial?.pendingChunkReceived).toBe(1);
    });
  });

  it("no-ops a stale LAST chunk from a superseded revision — its events never contaminate the in-progress sequence", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["b0", "b1"],
        chunk: { index: 0, total: 2 },
        dataRevision: REVISION_B,
      });

      await apply(context, {
        eventIds: ["a-late"],
        chunk: { index: 2, total: 3 },
        dataRevision: REVISION_A,
      });

      const afterStale = await readState(context);
      expect(afterStale?.eventIds).toEqual(["b0", "b1"]);
      expect(afterStale?.dataRevision).toBeNull();
      expect(afterStale?.pendingChunkRevision).toBe(REVISION_B);

      await apply(context, {
        eventIds: ["b0", "b1"],
        chunk: { index: 0, total: 2 },
        dataRevision: REVISION_B,
      });
      await apply(context, {
        eventIds: ["b2", "b3"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_B,
      });

      const afterRepair = await readState(context);
      expect(afterRepair?.eventIds).toEqual(["b0", "b1", "b2", "b3"]);
      expect(afterRepair?.dataRevision).toBe(REVISION_B);
      expect(afterRepair?.pendingChunkRevision).toBeNull();
    });
  });

  it("no-ops a lone LAST chunk that arrives before its own chunk 0 (nothing is persisted)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["last-first"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_A,
      });

      expect(await readState(context)).toBeNull();

      await apply(context, {
        eventIds: ["a0"],
        chunk: { index: 0, total: 2 },
        dataRevision: REVISION_A,
      });
      await apply(context, {
        eventIds: ["a1"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_A,
      });

      const afterRepair = await readState(context);
      expect(afterRepair?.eventIds).toEqual(["a0", "a1"]);
      expect(afterRepair?.dataRevision).toBe(REVISION_A);
      expect(afterRepair?.pendingChunkRevision).toBeNull();
    });
  });

  it("does NOT commit the revision when an interior chunk was dropped (completeness gap)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["a0"],
        chunk: { index: 0, total: 3 },
        dataRevision: REVISION_A,
      });

      await apply(context, {
        eventIds: ["a2"],
        chunk: { index: 2, total: 3 },
        dataRevision: REVISION_A,
      });

      const afterGap = await readState(context);
      expect(afterGap?.dataRevision).toBeNull();
      expect(afterGap?.pendingChunkRevision).toBe(REVISION_A);
      expect(afterGap?.pendingChunkReceived).toBe(1);

      await apply(context, {
        eventIds: ["a1"],
        chunk: { index: 1, total: 3 },
        dataRevision: REVISION_A,
      });
      await apply(context, {
        eventIds: ["a2"],
        chunk: { index: 2, total: 3 },
        dataRevision: REVISION_A,
      });

      const afterComplete = await readState(context);
      expect(afterComplete?.eventIds).toEqual(["a0", "a1", "a2"]);
      expect(afterComplete?.dataRevision).toBe(REVISION_A);
      expect(afterComplete?.pendingChunkRevision).toBeNull();
    });
  });

  it("commits atomically and clears the marker when the full sequence lands in order", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["a0", "a1"],
        chunk: { index: 0, total: 2 },
        dataRevision: REVISION_A,
      });
      const midway = await readState(context);
      expect(midway?.dataRevision).toBeNull();
      expect(midway?.pendingChunkRevision).toBe(REVISION_A);

      await apply(context, {
        eventIds: ["a2", "a3"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_A,
      });

      const persisted = await readState(context);
      expect(persisted?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(persisted?.dataRevision).toBe(REVISION_A);
      expect(persisted?.pendingChunkRevision).toBeNull();
    });
  });

  it("ISS-6167: a chunked RE-SEND at the committed revision acks every chunk, keeps the committed snapshot whole, and clears the marker", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["a0", "a1", "a2", "a3"],
        chunk: { index: 0, total: 1 },
        dataRevision: REVISION_A,
      });
      const committed = await readState(context);
      expect(committed?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(committed?.dataRevision).toBe(REVISION_A);

      const ackChunk0 = await apply(context, {
        eventIds: ["a0", "a1"],
        chunk: { index: 0, total: 3 },
        dataRevision: REVISION_A,
      });
      expect(ackChunk0).toEqual([EXTERNAL_SESSION_ID]);

      const afterFirstChunk = await readState(context);
      expect(afterFirstChunk?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(afterFirstChunk?.dataRevision).toBe(REVISION_A);
      expect(afterFirstChunk?.pendingChunkRevision).toBe(REVISION_A);
      expect(afterFirstChunk?.pendingChunkTotal).toBe(3);
      expect(afterFirstChunk?.pendingChunkReceived).toBe(1);

      const ackChunk1 = await apply(context, {
        eventIds: ["a2"],
        chunk: { index: 1, total: 3 },
        dataRevision: REVISION_A,
      });
      const ackChunk2 = await apply(context, {
        eventIds: ["a3"],
        chunk: { index: 2, total: 3 },
        dataRevision: REVISION_A,
      });
      expect(ackChunk1).toEqual([EXTERNAL_SESSION_ID]);
      expect(ackChunk2).toEqual([EXTERNAL_SESSION_ID]);

      const afterResend = await readState(context);
      expect(afterResend?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(afterResend?.dataRevision).toBe(REVISION_A);
      expect(afterResend?.pendingChunkRevision).toBeNull();
      expect(afterResend?.pendingChunkTotal).toBeNull();
      expect(afterResend?.pendingChunkReceived).toBeNull();
    });
  });

  it("ISS-6166 review: a re-send RE-CHUNKED at a smaller total cannot close the staged sequence", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["a0", "a1", "a2", "a3"],
        chunk: { index: 0, total: 1 },
        dataRevision: REVISION_A,
      });
      await apply(context, {
        eventIds: ["a0"],
        chunk: { index: 0, total: 4 },
        dataRevision: REVISION_A,
      });

      const ack = await apply(context, {
        eventIds: ["rechunked"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_A,
      });
      expect(ack).toEqual([]);

      const afterRechunkedTail = await readState(context);
      expect(afterRechunkedTail?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(afterRechunkedTail?.pendingChunkRevision).toBe(REVISION_A);
      expect(afterRechunkedTail?.pendingChunkTotal).toBe(4);
      expect(afterRechunkedTail?.pendingChunkReceived).toBe(1);

      await apply(context, {
        eventIds: ["a0", "a1"],
        chunk: { index: 0, total: 2 },
        dataRevision: REVISION_A,
      });
      const tailAck = await apply(context, {
        eventIds: ["a2", "a3"],
        chunk: { index: 1, total: 2 },
        dataRevision: REVISION_A,
      });
      expect(tailAck).toEqual([EXTERNAL_SESSION_ID]);

      const afterRepair = await readState(context);
      expect(afterRepair?.eventIds).toEqual(["a0", "a1", "a2", "a3"]);
      expect(afterRepair?.dataRevision).toBe(REVISION_A);
      expect(afterRepair?.pendingChunkRevision).toBeNull();
      expect(afterRepair?.pendingChunkTotal).toBeNull();
      expect(afterRepair?.pendingChunkReceived).toBeNull();
    });
  });

  it("commits an unchunked whole session directly and never stages a marker", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const context = await setup();

      await apply(context, {
        eventIds: ["e0", "e1", "e2"],
        chunk: { index: 0, total: 1 },
        dataRevision: REVISION_A,
      });

      const persisted = await readState(context);
      expect(persisted?.eventIds).toEqual(["e0", "e1", "e2"]);
      expect(persisted?.dataRevision).toBe(REVISION_A);
      expect(persisted?.pendingChunkRevision).toBeNull();
    });
  });

  describe("a revision-less payload must not end an assembling sequence (ISS-8131)", () => {
    it("holds the revision-less payload for an echo-capable client, so the sequence commits its OWN derivation alone", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await setup();
        const echo = { wantsAcceptedSessionIds: true };

        await apply(
          context,
          {
            eventIds: ["a0", "a1"],
            chunk: { index: 0, total: 1 },
            dataRevision: REVISION_A,
          },
          echo
        );
        await apply(
          context,
          {
            eventIds: ["b0"],
            chunk: { index: 0, total: 3 },
            dataRevision: REVISION_B,
          },
          echo
        );

        const heldAck = await apply(
          context,
          { eventIds: ["a0"], chunk: null, dataRevision: 0 },
          echo
        );
        expect(heldAck).toEqual([]);

        const afterHold = await readState(context);
        expect(afterHold?.pendingChunkRevision).toBe(REVISION_B);
        expect(afterHold?.pendingChunkTotal).toBe(3);
        expect(afterHold?.pendingChunkReceived).toBe(1);
        expect(afterHold?.eventIds).toEqual(["b0"]);
        expect(afterHold?.dataRevision).toBe(REVISION_A);

        await apply(
          context,
          {
            eventIds: ["b1"],
            chunk: { index: 1, total: 3 },
            dataRevision: REVISION_B,
          },
          echo
        );
        const tailAck = await apply(
          context,
          {
            eventIds: ["b2"],
            chunk: { index: 2, total: 3 },
            dataRevision: REVISION_B,
          },
          echo
        );
        expect(tailAck).toEqual([EXTERNAL_SESSION_ID]);

        const committed = await readState(context);
        expect(committed?.dataRevision).toBe(REVISION_B);
        expect(committed?.pendingChunkRevision).toBeNull();
        expect(committed?.pendingChunkTotal).toBeNull();
        expect(committed?.pendingChunkReceived).toBeNull();
        expect(committed?.eventIds).toEqual(["b0", "b1", "b2"]);
      });
    });

    it("holds an OMITTED dataRevision, not just the folded sentinel, and lets the sequence commit clean", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await setup();
        const echo = { wantsAcceptedSessionIds: true };

        await apply(
          context,
          {
            eventIds: ["b0"],
            chunk: { index: 0, total: 2 },
            dataRevision: REVISION_B,
          },
          echo
        );

        const heldAck = await apply(
          context,
          { eventIds: ["a0"], chunk: null, dataRevision: null },
          echo
        );
        expect(heldAck).toEqual([]);

        const afterHold = await readState(context);
        expect(afterHold?.pendingChunkRevision).toBe(REVISION_B);
        expect(afterHold?.pendingChunkReceived).toBe(1);
        expect(afterHold?.eventIds).toEqual(["b0"]);

        const tailAck = await apply(
          context,
          {
            eventIds: ["b1"],
            chunk: { index: 1, total: 2 },
            dataRevision: REVISION_B,
          },
          echo
        );
        expect(tailAck).toEqual([EXTERNAL_SESSION_ID]);

        const committed = await readState(context);
        expect(committed?.dataRevision).toBe(REVISION_B);
        expect(committed?.pendingChunkRevision).toBeNull();
        expect(committed?.eventIds).toEqual(["b0", "b1"]);
      });
    });

    it("cannot hold for a PRE-ECHO client, so its sentinel-0 apply still commits the union — degraded, but never stranded", async () => {
      await joinAmbientTransactionForSessionSyncWrites(async () => {
        const context = await setup();

        await apply(context, {
          eventIds: ["a0", "a1"],
          chunk: { index: 0, total: 1 },
          dataRevision: REVISION_A,
        });
        await apply(context, {
          eventIds: ["b0"],
          chunk: { index: 0, total: 3 },
          dataRevision: REVISION_B,
        });

        const staged = await readState(context);
        expect(staged?.eventIds).toEqual(["b0"]);
        expect(staged?.pendingChunkRevision).toBe(REVISION_B);
        expect(staged?.pendingChunkTotal).toBe(3);
        expect(staged?.pendingChunkReceived).toBe(1);

        const foldedAck = await apply(context, {
          eventIds: ["a0"],
          chunk: null,
          dataRevision: 0,
        });
        expect(foldedAck).toEqual([EXTERNAL_SESSION_ID]);

        const afterFold = await readState(context);
        expect(afterFold?.pendingChunkRevision).toBe(REVISION_B);
        expect(afterFold?.pendingChunkTotal).toBe(3);
        expect(afterFold?.pendingChunkReceived).toBe(1);
        expect(afterFold?.dataRevision).toBe(REVISION_A);
        expect(afterFold?.eventIds).toEqual(["a0", "b0"]);

        await apply(context, {
          eventIds: ["b1"],
          chunk: { index: 1, total: 3 },
          dataRevision: REVISION_B,
        });
        const tailAck = await apply(context, {
          eventIds: ["b2"],
          chunk: { index: 2, total: 3 },
          dataRevision: REVISION_B,
        });
        expect(tailAck).toEqual([EXTERNAL_SESSION_ID]);

        const committed = await readState(context);
        expect(committed?.dataRevision).toBe(REVISION_B);
        expect(committed?.pendingChunkRevision).toBeNull();
        expect(committed?.pendingChunkTotal).toBeNull();
        expect(committed?.pendingChunkReceived).toBeNull();
        expect(committed?.eventIds).toEqual(["a0", "b0", "b1", "b2"]);
      });
    });
  });
});
