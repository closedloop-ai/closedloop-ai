import { describe, expect, it, vi } from "vitest";
import {
  IndexKeyOrigin,
  indexKeyLookupCandidates,
  normalizeStoredIndexKey,
  resolveByAnyIndexKey,
} from "./index-key-lookup";
import {
  hasProjectedIndexKeyShape,
  INDEX_KEY_MAX_BYTES,
  projectIndexKey,
} from "./index-key-projection";

const OVER_BUDGET = "s".repeat(INDEX_KEY_MAX_BYTES + 1);
const PROJECTED = projectIndexKey(OVER_BUDGET).value;
const IN_BUDGET = "019ff900-1000-7000-8000-000000000001";

function storeHolding(storedKeys: readonly string[]) {
  return vi.fn((candidate: string) =>
    Promise.resolve(
      storedKeys.includes(candidate) ? { artifactId: `row:${candidate}` } : null
    )
  );
}

describe("resolveByAnyIndexKey", () => {
  it("resolves a legacy row still stored under its RAW key", async () => {
    const find = storeHolding([OVER_BUDGET]);

    const match = await resolveByAnyIndexKey(OVER_BUDGET, find);

    expect(match?.record).toEqual({ artifactId: `row:${OVER_BUDGET}` });
    expect(match?.storedKey).toBe(OVER_BUDGET);
  });

  it("prefers the PROJECTED row and never probes the raw key when it exists", async () => {
    const find = storeHolding([PROJECTED, OVER_BUDGET]);

    const match = await resolveByAnyIndexKey(OVER_BUDGET, find);

    expect(match?.storedKey).toBe(PROJECTED);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find).toHaveBeenCalledWith(PROJECTED);
  });

  it("costs exactly one probe for a value inside the byte budget", async () => {
    const find = storeHolding([IN_BUDGET]);

    const match = await resolveByAnyIndexKey(IN_BUDGET, find);

    expect(match?.storedKey).toBe(IN_BUDGET);
    expect(find).toHaveBeenCalledTimes(1);
  });

  it("returns null when the identity has no row under any candidate", async () => {
    const find = storeHolding([]);

    expect(await resolveByAnyIndexKey(OVER_BUDGET, find)).toBeNull();
    expect(find).toHaveBeenCalledTimes(2);
  });

  it("never re-projects a STORED value, which would land on a key no table holds", async () => {
    const find = storeHolding([PROJECTED]);

    const match = await resolveByAnyIndexKey(
      PROJECTED,
      find,
      IndexKeyOrigin.Stored
    );

    expect(match?.storedKey).toBe(PROJECTED);
    expect(find).not.toHaveBeenCalledWith(projectIndexKey(PROJECTED).value);
  });
});

describe("indexKeyLookupCandidates", () => {
  it("offers the projected key then the raw key for an over-budget WIRE value", () => {
    expect(indexKeyLookupCandidates(OVER_BUDGET)).toEqual([
      PROJECTED,
      OVER_BUDGET,
    ]);
  });

  it("offers a STORED projected key only as itself", () => {
    expect(hasProjectedIndexKeyShape(PROJECTED)).toBe(true);
    expect(indexKeyLookupCandidates(PROJECTED, IndexKeyOrigin.Stored)).toEqual([
      PROJECTED,
    ]);
  });

  it("offers a STORED raw over-budget key plus the key it would project to", () => {
    expect(
      indexKeyLookupCandidates(OVER_BUDGET, IndexKeyOrigin.Stored)
    ).toEqual([OVER_BUDGET, PROJECTED]);
  });

  it("degenerates to the single key for an in-budget value in either origin", () => {
    expect(indexKeyLookupCandidates(IN_BUDGET)).toEqual([IN_BUDGET]);
    expect(indexKeyLookupCandidates(IN_BUDGET, IndexKeyOrigin.Stored)).toEqual([
      IN_BUDGET,
    ]);
  });
});

describe("normalizeStoredIndexKey", () => {
  it("folds a legacy RAW key onto the projected key callers index on", () => {
    expect(normalizeStoredIndexKey(OVER_BUDGET)).toBe(PROJECTED);
  });

  it("returns an already-projected key unchanged", () => {
    expect(normalizeStoredIndexKey(PROJECTED)).toBe(PROJECTED);
    expect(projectIndexKey(PROJECTED).value).not.toBe(PROJECTED);
  });

  it("leaves an in-budget key alone", () => {
    expect(normalizeStoredIndexKey(IN_BUDGET)).toBe(IN_BUDGET);
  });
});
