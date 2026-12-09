import { CURRENT_DATA_REVISION_POLICY_PAIR } from "@repo/api/src/types/data-revision-policy-pairs";
import { describe, expect, it } from "vitest";
import {
  type ChunkGatingInput,
  resolveChunkGating,
} from "./chunk-revision-gating";

const BASE = CURRENT_DATA_REVISION_POLICY_PAIR.base;
const ATTRIBUTION = CURRENT_DATA_REVISION_POLICY_PAIR.attribution;
const OLDER_GENERATION = BASE - 1;
const NEWER_GENERATION = ATTRIBUTION + 2;

const CLEARED_MARKER = {
  pendingChunkRevision: null,
  pendingChunkTotal: null,
  pendingChunkReceived: null,
};

function gate(overrides: Partial<ChunkGatingInput>) {
  return resolveChunkGating({
    incomingRevision: BASE,
    chunk: null,
    existingRevision: null,
    existingPendingRevision: null,
    existingPendingTotal: null,
    existingPendingReceived: null,
    ...overrides,
  });
}

describe("resolveChunkGating across a parse-policy flip (ISS-13319)", () => {
  it("accepts the base revision over a committed attribution revision (flip off)", () => {
    const d = gate({ incomingRevision: BASE, existingRevision: ATTRIBUTION });
    expect(d.isForeignChunk).toBe(false);
    expect(d.shouldReplace).toBe(true);
    expect(d.shouldCommitRevision).toBe(true);
    expect(d.pendingChunkPatch).toEqual(CLEARED_MARKER);
  });

  it("accepts the attribution revision over a committed base revision (flip on)", () => {
    const d = gate({ incomingRevision: ATTRIBUTION, existingRevision: BASE });
    expect(d.isForeignChunk).toBe(false);
    expect(d.shouldReplace).toBe(true);
    expect(d.shouldCommitRevision).toBe(true);
  });

  it("assembles and commits a chunked flip-off sequence over a committed attribution revision", () => {
    const opening = gate({
      incomingRevision: BASE,
      existingRevision: ATTRIBUTION,
      chunk: { index: 0, total: 2 },
    });
    expect(opening.isForeignChunk).toBe(false);
    expect(opening.shouldReplace).toBe(true);
    expect(opening.shouldCommitRevision).toBe(false);
    expect(opening.pendingChunkPatch).toEqual({
      pendingChunkRevision: BASE,
      pendingChunkTotal: 2,
      pendingChunkReceived: 1,
    });

    const tail = gate({
      incomingRevision: BASE,
      existingRevision: ATTRIBUTION,
      existingPendingRevision: BASE,
      existingPendingTotal: 2,
      existingPendingReceived: 1,
      chunk: { index: 1, total: 2 },
    });
    expect(tail.isForeignChunk).toBe(false);
    expect(tail.shouldReplace).toBe(false);
    expect(tail.shouldCommitRevision).toBe(true);
    expect(tail.pendingChunkPatch).toEqual(CLEARED_MARKER);
  });

  it("replaces again when the flag flips back on while the flip-off sequence is staged", () => {
    const staged = {
      existingRevision: ATTRIBUTION,
      existingPendingRevision: BASE,
      existingPendingTotal: 3,
      existingPendingReceived: 1,
    } satisfies Partial<ChunkGatingInput>;

    const chunked = gate({
      ...staged,
      incomingRevision: ATTRIBUTION,
      chunk: { index: 0, total: 2 },
    });
    expect(chunked.isForeignChunk).toBe(false);
    expect(chunked.shouldReplace).toBe(true);
    expect(chunked.pendingChunkPatch).toEqual({
      pendingChunkRevision: ATTRIBUTION,
      pendingChunkTotal: 2,
      pendingChunkReceived: 1,
    });

    const whole = gate({ ...staged, incomingRevision: ATTRIBUTION });
    expect(whole.isForeignChunk).toBe(false);
    expect(whole.shouldReplace).toBe(true);
    expect(whole.shouldCommitRevision).toBe(true);
    expect(whole.pendingChunkPatch).toEqual(CLEARED_MARKER);
  });

  it("keeps a following chunk of the superseded sequence foreign", () => {
    const d = gate({
      incomingRevision: ATTRIBUTION,
      existingRevision: ATTRIBUTION,
      existingPendingRevision: BASE,
      existingPendingTotal: 2,
      existingPendingReceived: 1,
      chunk: { index: 1, total: 2 },
    });
    expect(d.isForeignChunk).toBe(true);
    expect(d.shouldCommitRevision).toBe(false);
    expect(d.pendingChunkPatch).toEqual({});
  });

  it("leaves a re-send at the committed revision an unchanged no-op", () => {
    const d = gate({ incomingRevision: BASE, existingRevision: BASE });
    expect(d.isForeignChunk).toBe(false);
    expect(d.shouldReplace).toBe(false);
    expect(d.shouldCommitRevision).toBe(false);
  });

  describe("a genuinely older copy is still refused", () => {
    it.each([
      ["committed attribution", { existingRevision: ATTRIBUTION }],
      ["committed base", { existingRevision: BASE }],
      [
        "a flip-off sequence staged over attribution",
        {
          existingRevision: ATTRIBUTION,
          existingPendingRevision: BASE,
          existingPendingTotal: 2,
          existingPendingReceived: 1,
        },
      ],
    ])("an older generation over %s is foreign", (_label, existing) => {
      for (const chunk of [null, { index: 0, total: 2 }]) {
        const d = gate({
          ...existing,
          incomingRevision: OLDER_GENERATION,
          chunk,
        });
        expect(d.isForeignChunk).toBe(true);
        expect(d.shouldReplace).toBe(false);
        expect(d.shouldCommitRevision).toBe(false);
        expect(d.pendingChunkPatch).toEqual({});
      }
    });

    it("either revision of the pair is foreign over a newer generation", () => {
      for (const incomingRevision of [BASE, ATTRIBUTION]) {
        const d = gate({
          incomingRevision,
          existingRevision: NEWER_GENERATION,
        });
        expect(d.isForeignChunk).toBe(true);
        expect(d.shouldCommitRevision).toBe(false);
      }
    });
  });
});
