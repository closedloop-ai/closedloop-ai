import { describe, expect, it } from "vitest";
import {
  type ChunkGatingDecision,
  type ChunkGatingInput,
  type PendingChunkPatch,
  resolveChunkGating,
} from "./chunk-revision-gating";

const NO_PENDING = {
  existingPendingRevision: null,
  existingPendingTotal: null,
  existingPendingReceived: null,
} satisfies Partial<ChunkGatingInput>;

function gate(overrides: Partial<ChunkGatingInput>) {
  return resolveChunkGating({
    incomingRevision: 1,
    chunk: null,
    existingRevision: null,
    ...NO_PENDING,
    ...overrides,
  });
}

describe("resolveChunkGating", () => {
  describe("unchunked whole session", () => {
    it("replaces and commits directly on a differing revision, staging nothing", () => {
      const d = gate({ incomingRevision: 5, existingRevision: 4, chunk: null });
      expect(d.shouldReplace).toBe(true);
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });

    it("does not replace when the revision is unchanged, but still clears any stale marker", () => {
      const d = gate({ incomingRevision: 4, existingRevision: 4, chunk: null });
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });
  });

  describe("in-order multi-chunk sequence", () => {
    it("chunk 0 replaces and stages revision/total/received=1 without committing", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 0, total: 3 },
      });
      expect(d.shouldReplace).toBe(true);
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: 7,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
      });
    });

    it("interior chunk advances only the received-count, still not committing", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 1, total: 3 },
        existingPendingRevision: 7,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({ pendingChunkReceived: 2 });
    });

    it("last chunk of a complete sequence commits and clears the marker", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 2, total: 3 },
        existingPendingRevision: 7,
        existingPendingTotal: 3,
        existingPendingReceived: 2,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });
  });

  describe("completeness — a dropped interior chunk must not commit", () => {
    it("last chunk does NOT commit when a leading chunk never arrived (gap)", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 2, total: 3 },
        existingPendingRevision: 7,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({ pendingChunkReceived: 1 });
    });

    it("chunk 0 re-firing on a partly-received sequence resets the counter rather than inflating it", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 0, total: 3 },
        existingPendingRevision: 7,
        existingPendingTotal: 3,
        existingPendingReceived: 2,
      });
      expect(d.shouldReplace).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: 7,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
      });
    });
  });

  describe("foreign chunk — stale / out-of-order / no chunk 0 staged", () => {
    it("flags a non-first chunk when no sequence is staged (arrived before its chunk 0)", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 1, total: 3 },
        existingPendingRevision: null,
        existingPendingTotal: null,
        existingPendingReceived: null,
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("flags a stale last chunk from a superseded revision while a newer sequence assembles", () => {
      const d = gate({
        incomingRevision: 7,
        existingRevision: 6,
        chunk: { index: 2, total: 3 },
        existingPendingRevision: 8,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("does NOT flag chunk 0 as foreign even when a different sequence is staged (it restarts)", () => {
      const d = gate({
        incomingRevision: 9,
        existingRevision: 6,
        chunk: { index: 0, total: 2 },
        existingPendingRevision: 8,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldReplace).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: 9,
        pendingChunkTotal: 2,
        pendingChunkReceived: 1,
      });
    });
  });

  describe("stale revision — old producer / new cloud (FEA-3595)", () => {
    it("rejects an unchunked payload whose revision is lower than the committed one", () => {
      const d = gate({
        incomingRevision: 39,
        existingRevision: 41,
        chunk: null,
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
    });

    it("rejects chunk 0 of a lower revision so it cannot open a stale sequence", () => {
      const d = gate({
        incomingRevision: 39,
        existingRevision: 41,
        chunk: { index: 0, total: 3 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });
  });

  describe("null / absent revision", () => {
    it("never commits, and stages no REVISION, when a chunked payload carries no dataRevision", () => {
      const d = gate({
        incomingRevision: null,
        existingRevision: 4,
        chunk: { index: 0, total: 2 },
      });
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({ pendingChunkReceived: 1 });
    });
  });

  describe("high-water mark across committed and pending (FEA-3595)", () => {
    const STAGED_41_OVER_39 = {
      existingRevision: 39,
      existingPendingRevision: 41,
      existingPendingTotal: 3,
      existingPendingReceived: 1,
    } satisfies Partial<ChunkGatingInput>;

    it("rejects a delayed lower-revision UNCHUNKED payload that outranks only the committed revision", () => {
      const d = gate({
        ...STAGED_41_OVER_39,
        incomingRevision: 40,
        chunk: null,
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("rejects a delayed lower-revision CHUNK 0 that outranks only the committed revision", () => {
      const d = gate({
        ...STAGED_41_OVER_39,
        incomingRevision: 40,
        chunk: { index: 0, total: 2 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("still commits the staged higher sequence after the delayed payload was rejected", () => {
      const interior = gate({
        ...STAGED_41_OVER_39,
        incomingRevision: 41,
        chunk: { index: 1, total: 3 },
      });
      expect(interior.isForeignChunk).toBe(false);
      expect(interior.pendingChunkPatch.pendingChunkReceived).toBe(2);

      const last = gate({
        ...STAGED_41_OVER_39,
        existingPendingReceived: 2,
        incomingRevision: 41,
        chunk: { index: 2, total: 3 },
      });
      expect(last.isForeignChunk).toBe(false);
      expect(last.shouldCommitRevision).toBe(true);
    });

    it("preserves the same-pending chunk-0 restart so an interrupted sequence can repair itself", () => {
      const d = gate({
        ...STAGED_41_OVER_39,
        existingPendingReceived: 2,
        incomingRevision: 41,
        chunk: { index: 0, total: 3 },
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldReplace).toBe(true);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: 41,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
      });
    });

    it("treats a payload equal to the committed revision as an idempotent no-op even with nothing staged", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        chunk: null,
      });
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
    });
  });

  describe("chunked re-send of the committed revision (ISS-6167)", () => {
    it("reports every chunk persisted, so the desktop's final-chunk ack can clear the outbox row", () => {
      const decisions = driveSequence({
        incomingRevision: 41,
        existingRevision: 41,
        total: 3,
      });

      expect(decisions.map((d) => d.isForeignChunk)).toEqual([
        false,
        false,
        false,
      ]);
    });

    it("STAGES the sequence on chunk 0 without delete-replacing the committed children", () => {
      const decisions = driveSequence({
        incomingRevision: 41,
        existingRevision: 41,
        total: 3,
      });

      expect(decisions.map((d) => d.shouldReplace)).toEqual([
        false,
        false,
        false,
      ]);
      expect(decisions[0].pendingChunkPatch).toEqual({
        pendingChunkRevision: 41,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
      });
      expect(decisions[1].pendingChunkPatch).toEqual({
        pendingChunkReceived: 2,
      });
      expect(decisions.map((d) => d.shouldCommitRevision)).toEqual([
        false,
        false,
        true,
      ]);
      expect(decisions[2].pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });

    it("keeps the delete-replace on an ADVANCING sequence, so the carve-out is narrow", () => {
      const decisions = driveSequence({
        incomingRevision: 42,
        existingRevision: 41,
        total: 3,
      });
      expect(decisions.map((d) => d.shouldReplace)).toEqual([
        true,
        false,
        false,
      ]);
    });

    it("does not start deleting when chunk 0 RESTARTS a marker staged at the committed revision", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: 41,
        existingPendingTotal: 3,
        existingPendingReceived: 2,
        chunk: { index: 0, total: 3 },
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldReplace).toBe(false);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: 41,
        pendingChunkTotal: 3,
        pendingChunkReceived: 1,
      });
    });

    it("leaves a NEWER staged sequence untouched when a committed-revision chunk arrives late", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: 42,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
        chunk: { index: 1, total: 3 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("still rejects a genuinely stale chunked re-send below the committed revision", () => {
      const decisions = driveSequence({
        incomingRevision: 40,
        existingRevision: 41,
        total: 3,
      });
      expect(decisions.every((d) => d.isForeignChunk)).toBe(true);
    });

    it("leaves an UNCHUNKED equal-revision payload the idempotent no-op it already was", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        chunk: { index: 0, total: 1 },
      });
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
    });
  });

  describe("sequence identity is (revision, total), not the revision alone", () => {
    it("flags a non-first chunk whose total disagrees with the staged sequence", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: 41,
        existingPendingTotal: 100,
        existingPendingReceived: 1,
        chunk: { index: 1, total: 2 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("does not commit a 2-chunk re-send over a marker staged at 100 chunks", () => {
      const staged = gate({
        incomingRevision: 41,
        existingRevision: 41,
        chunk: { index: 0, total: 100 },
      });
      expect(staged.pendingChunkPatch).toEqual({
        pendingChunkRevision: 41,
        pendingChunkTotal: 100,
        pendingChunkReceived: 1,
      });

      const rechunkedTail = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: staged.pendingChunkPatch.pendingChunkRevision,
        existingPendingTotal: staged.pendingChunkPatch.pendingChunkTotal,
        existingPendingReceived: staged.pendingChunkPatch.pendingChunkReceived,
        chunk: { index: 1, total: 2 },
      });
      expect(rechunkedTail.isForeignChunk).toBe(true);
      expect(rechunkedTail.shouldCommitRevision).toBe(false);
      expect(rechunkedTail.pendingChunkPatch).toEqual({});
    });

    it("lets the re-chunked sequence repair itself from its own chunk 0", () => {
      const restaged = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: 41,
        existingPendingTotal: 100,
        existingPendingReceived: 1,
        chunk: { index: 0, total: 2 },
      });
      expect(restaged.isForeignChunk).toBe(false);
      expect(restaged.pendingChunkPatch).toEqual({
        pendingChunkRevision: 41,
        pendingChunkTotal: 2,
        pendingChunkReceived: 1,
      });

      const tail = gate({
        incomingRevision: 41,
        existingRevision: 41,
        existingPendingRevision: 41,
        existingPendingTotal: 2,
        existingPendingReceived: 1,
        chunk: { index: 1, total: 2 },
      });
      expect(tail.isForeignChunk).toBe(false);
      expect(tail.shouldCommitRevision).toBe(true);
    });

    it("flags a matching-revision chunk when no total was ever staged", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 40,
        existingPendingRevision: 41,
        existingPendingTotal: null,
        existingPendingReceived: 1,
        chunk: { index: 1, total: 2 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });
  });

  describe("a revision-less unchunked payload must not end a sequence it does not own (ISS-8131)", () => {
    const ASSEMBLING_41_OVER_39 = {
      existingRevision: 39,
      existingPendingRevision: 41,
      existingPendingTotal: 3,
      existingPendingReceived: 1,
    } satisfies Partial<ChunkGatingInput>;

    it("omits all three pending keys so the staged marker survives", () => {
      const d = gate({
        ...ASSEMBLING_41_OVER_39,
        incomingRevision: null,
        chunk: null,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("flags a revision-less UNCHUNKED payload landing mid-sequence", () => {
      expect(
        gate({
          ...ASSEMBLING_41_OVER_39,
          incomingRevision: null,
          chunk: null,
        }).revisionlessMidSequence
      ).toBe(true);
    });

    it("flags a revision-less CHUNK 0 landing mid-sequence, which the unchunked guard alone does not cover", () => {
      expect(
        gate({
          ...ASSEMBLING_41_OVER_39,
          incomingRevision: null,
          chunk: { index: 0, total: 3 },
        }).revisionlessMidSequence
      ).toBe(true);
    });

    it("does NOT flag a revision-less payload when no sequence is staged", () => {
      expect(
        gate({
          ...NO_PENDING,
          existingRevision: 39,
          incomingRevision: null,
          chunk: null,
        }).revisionlessMidSequence
      ).toBe(false);
    });

    it("does NOT flag a payload that carries a real revision mid-sequence", () => {
      expect(
        gate({
          ...ASSEMBLING_41_OVER_39,
          incomingRevision: 41,
          chunk: { index: 1, total: 3 },
        }).revisionlessMidSequence
      ).toBe(false);
    });

    it("does NOT flag a revision-less FOLLOWING chunk — already refused as foreign", () => {
      const d = gate({
        ...ASSEMBLING_41_OVER_39,
        incomingRevision: null,
        chunk: { index: 1, total: 3 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.revisionlessMidSequence).toBe(false);
    });

    it("lets the interrupted rev-41 sequence still complete and commit", () => {
      let pending: PendingState = {
        existingPendingRevision: 41,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      };
      pending = applyPendingPatch(
        pending,
        gate({ ...ASSEMBLING_41_OVER_39, incomingRevision: null, chunk: null })
          .pendingChunkPatch
      );
      expect(pending).toEqual({
        existingPendingRevision: 41,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });

      const interior = resolveChunkGating({
        ...pending,
        incomingRevision: 41,
        existingRevision: 39,
        chunk: { index: 1, total: 3 },
      });
      expect(interior.isForeignChunk).toBe(false);
      pending = applyPendingPatch(pending, interior.pendingChunkPatch);

      const last = resolveChunkGating({
        ...pending,
        incomingRevision: 41,
        existingRevision: 39,
        chunk: { index: 2, total: 3 },
      });
      expect(last.isForeignChunk).toBe(false);
      expect(last.shouldCommitRevision).toBe(true);
    });

    it("keeps an ABANDONED marker too — the disclosed cost of the fix", () => {
      const d = gate({
        existingRevision: 39,
        existingPendingRevision: 41,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
        incomingRevision: null,
        chunk: null,
      });
      expect(d.pendingChunkPatch).toEqual({});
    });

    it("leaves a chunked chunk-0 ORPHAN counter alone (behaviour pinned, not fixed)", () => {
      const orphaning = gate({
        incomingRevision: null,
        existingRevision: 4,
        chunk: { index: 0, total: 2 },
      });
      expect(orphaning.pendingChunkPatch).toEqual({ pendingChunkReceived: 1 });

      const later = gate({
        incomingRevision: null,
        existingRevision: 4,
        chunk: null,
        existingPendingRevision: null,
        existingPendingTotal: null,
        existingPendingReceived: 1,
      });
      expect(later.pendingChunkPatch).toEqual({});
    });
  });

  describe("high-water mark when NOTHING is committed yet (ISS-8131 item 7)", () => {
    it("flags a lower unchunked payload as foreign against a pending-only session", () => {
      const d = gate({
        incomingRevision: 5,
        chunk: null,
        existingRevision: null,
        existingPendingRevision: 7,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldReplace).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });
  });

  describe("outbox replay of an interior chunk (ISS-8131 item 8)", () => {
    const ASSEMBLING_7_OF_4 = {
      incomingRevision: 7,
      existingRevision: 6,
      existingPendingRevision: 7,
      existingPendingTotal: 4,
      existingPendingReceived: 3,
    } satisfies Partial<ChunkGatingInput>;

    it("leaves the contiguous counter unchanged when chunk 1 is redelivered", () => {
      const d = gate({ ...ASSEMBLING_7_OF_4, chunk: { index: 1, total: 4 } });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({ pendingChunkReceived: 3 });
    });

    it("still commits on the real last chunk after that replay", () => {
      const d = gate({ ...ASSEMBLING_7_OF_4, chunk: { index: 3, total: 4 } });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldCommitRevision).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });
  });

  describe("unchunked payload AT the revision a sequence is assembling (ISS-8131 item 9)", () => {
    it("replaces and commits, abandoning the staged sequence", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 39,
        chunk: null,
        existingPendingRevision: 41,
        existingPendingTotal: 3,
        existingPendingReceived: 1,
      });
      expect(d.isForeignChunk).toBe(false);
      expect(d.shouldReplace).toBe(true);
      expect(d.shouldCommitRevision).toBe(true);
      expect(d.pendingChunkPatch).toEqual({
        pendingChunkRevision: null,
        pendingChunkTotal: null,
        pendingChunkReceived: null,
      });
    });

    it("strands the abandoned sequence's remaining chunks as foreign no-ops", () => {
      const d = gate({
        incomingRevision: 41,
        existingRevision: 41,
        chunk: { index: 1, total: 3 },
      });
      expect(d.isForeignChunk).toBe(true);
      expect(d.shouldCommitRevision).toBe(false);
      expect(d.pendingChunkPatch).toEqual({});
    });
  });
});

type PendingState = {
  existingPendingRevision: number | null;
  existingPendingTotal: number | null;
  existingPendingReceived: number | null;
};

function applyPendingPatch(
  state: PendingState,
  patch: PendingChunkPatch
): PendingState {
  return {
    existingPendingRevision:
      "pendingChunkRevision" in patch
        ? (patch.pendingChunkRevision ?? null)
        : state.existingPendingRevision,
    existingPendingTotal:
      "pendingChunkTotal" in patch
        ? (patch.pendingChunkTotal ?? null)
        : state.existingPendingTotal,
    existingPendingReceived:
      "pendingChunkReceived" in patch
        ? (patch.pendingChunkReceived ?? null)
        : state.existingPendingReceived,
  };
}

function driveSequence(args: {
  incomingRevision: number;
  existingRevision: number | null;
  total: number;
}) {
  let pending: PendingState = NO_PENDING;
  const decisions: ChunkGatingDecision[] = [];
  for (let index = 0; index < args.total; index += 1) {
    const decision = resolveChunkGating({
      ...pending,
      incomingRevision: args.incomingRevision,
      existingRevision: args.existingRevision,
      chunk: { index, total: args.total },
    });
    pending = applyPendingPatch(pending, decision.pendingChunkPatch);
    decisions.push(decision);
  }
  return decisions;
}
