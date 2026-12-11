import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  countProjected,
  INDEX_KEY_MAX_BYTES,
  INDEX_KEY_PROJECTION_MARKER,
  indexKeyCandidates,
  isReservedIndexKey,
  projectIndexKey,
  projectNullableIndexKey,
  resolveStoredIndexKey,
  storedIndexKeyCandidates,
} from "./index-key-projection";

const REALISTIC_CONTENT_HASH =
  "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

const LONGEST_REAL_REPOSITORY = `${"o".repeat(39)}/${"r".repeat(100)}`;

const OVER_TUPLE_LIMIT = "z".repeat(4000);

const MULTIBYTE_OVER_LIMIT = "中".repeat(2000);

const SURROGATE_LEFT = `${"z".repeat(430)}\uD800${OVER_TUPLE_LIMIT}`;
const SURROGATE_RIGHT = `${"z".repeat(430)}\uD801${OVER_TUPLE_LIMIT}`;

function storedHeadOf(value: string): string {
  const projected = projectIndexKey(value).value;
  const head = projected.slice(
    0,
    projected.indexOf(INDEX_KEY_PROJECTION_MARKER)
  );
  return Buffer.from(head, "utf8").toString("utf8");
}

describe("projectIndexKey — values that already fit are untouched", () => {
  it.each([
    ["a sha256 hex", REALISTIC_CONTENT_HASH],
    ["the longest real repository name", LONGEST_REAL_REPOSITORY],
    ["a harness name", "claude-code"],
    ["a model name", "claude-opus-4-20250514"],
    ["a session uuid", "0f5a1c2d-3e4b-4a1d-9b7e-2c9f0b715f4e"],
    ["an empty string", ""],
  ])(
    "passes %s through verbatim and reports no projection",
    (_label, value) => {
      const result = projectIndexKey(value);

      expect(result.value).toBe(value);
      expect(result.projected).toBe(false);
    }
  );
});

describe("projectIndexKey — values that cannot fit a btree tuple", () => {
  it("bounds a value past the 2704-byte index-tuple limit and says it bound", () => {
    const result = projectIndexKey(OVER_TUPLE_LIMIT);

    expect(result.projected).toBe(true);
    expect(Buffer.byteLength(result.value, "utf8")).toBeLessThanOrEqual(
      INDEX_KEY_MAX_BYTES
    );
    expect(Buffer.byteLength(result.value, "utf8") * 3).toBeLessThan(2704);
  });

  it("bounds by BYTES, not characters, so multibyte text cannot slip through", () => {
    expect(MULTIBYTE_OVER_LIMIT.length).toBe(2000);
    expect(Buffer.byteLength(MULTIBYTE_OVER_LIMIT, "utf8")).toBe(6000);

    const result = projectIndexKey(MULTIBYTE_OVER_LIMIT);

    expect(result.projected).toBe(true);
    expect(Buffer.byteLength(result.value, "utf8")).toBeLessThanOrEqual(
      INDEX_KEY_MAX_BYTES
    );
  });

  it("never emits a replacement character when the cut lands mid-sequence", () => {
    const result = projectIndexKey(MULTIBYTE_OVER_LIMIT);

    expect(result.value).not.toContain("�");
  });

  it("is deterministic, so a retry and a later re-sync resolve to the same row", () => {
    const first = projectIndexKey(OVER_TUPLE_LIMIT);
    const second = projectIndexKey(OVER_TUPLE_LIMIT);

    expect(second.value).toBe(first.value);
  });

  it("keeps two distinct over-long identities distinct", () => {
    const left = `${OVER_TUPLE_LIMIT}-alpha`;
    const right = `${OVER_TUPLE_LIMIT}-beta`;

    expect(projectIndexKey(left).value).not.toBe(projectIndexKey(right).value);
  });

  it("carries the marker and the digest of the WHOLE original", () => {
    const result = projectIndexKey(OVER_TUPLE_LIMIT);
    const digest = createHash("sha256")
      .update(Buffer.from(OVER_TUPLE_LIMIT, "utf16le"))
      .digest("hex");

    expect(result.value).toContain(INDEX_KEY_PROJECTION_MARKER);
    expect(result.value.endsWith(digest)).toBe(true);
    expect(result.value.startsWith("zzzz")).toBe(true);
  });

  it("keeps two identities distinct when the STORED head collapses them", () => {
    expect(SURROGATE_LEFT).not.toBe(SURROGATE_RIGHT);
    expect(storedHeadOf(SURROGATE_LEFT)).toBe(storedHeadOf(SURROGATE_RIGHT));

    expect(projectIndexKey(SURROGATE_LEFT).value).not.toBe(
      projectIndexKey(SURROGATE_RIGHT).value
    );
  });
});

describe("projectNullableIndexKey", () => {
  it("passes an absent value through as null and counts no projection", () => {
    expect(projectNullableIndexKey(null)).toEqual({
      value: null,
      projected: false,
    });
    expect(projectNullableIndexKey(undefined)).toEqual({
      value: null,
      projected: false,
    });
  });

  it("projects a present over-long value exactly like the required form", () => {
    expect(projectNullableIndexKey(OVER_TUPLE_LIMIT)).toEqual(
      projectIndexKey(OVER_TUPLE_LIMIT)
    );
  });
});

describe("countProjected", () => {
  it("counts only the projections that bound", () => {
    expect(
      countProjected(
        projectIndexKey(REALISTIC_CONTENT_HASH),
        projectIndexKey(OVER_TUPLE_LIMIT),
        projectNullableIndexKey(null),
        projectIndexKey(MULTIBYTE_OVER_LIMIT)
      )
    ).toBe(2);
  });

  it("is zero for an all-healthy batch, so the tally cannot measure traffic", () => {
    expect(
      countProjected(
        projectIndexKey(REALISTIC_CONTENT_HASH),
        projectIndexKey(LONGEST_REAL_REPOSITORY),
        projectNullableIndexKey(null)
      )
    ).toBe(0);
  });
});

describe("indexKeyCandidates", () => {
  it("asks for one key when the budget did not bind", () => {
    expect(indexKeyCandidates(REALISTIC_CONTENT_HASH)).toEqual([
      REALISTIC_CONTENT_HASH,
    ]);
  });

  it("also asks for the RAW key when the budget bound, projected first", () => {
    expect(indexKeyCandidates(OVER_TUPLE_LIMIT)).toEqual([
      projectIndexKey(OVER_TUPLE_LIMIT).value,
      OVER_TUPLE_LIMIT,
    ]);
  });
});

describe("resolveStoredIndexKey", () => {
  it("adopts the key an existing row is already stored under", () => {
    expect(resolveStoredIndexKey(OVER_TUPLE_LIMIT, OVER_TUPLE_LIMIT)).toEqual({
      value: OVER_TUPLE_LIMIT,
      projected: false,
    });
  });

  it("reports no projection when a legacy raw key is adopted", () => {
    expect(
      countProjected(resolveStoredIndexKey(OVER_TUPLE_LIMIT, OVER_TUPLE_LIMIT))
    ).toBe(0);
  });

  it("projects when no row exists yet, and counts that projection", () => {
    const resolved = resolveStoredIndexKey(OVER_TUPLE_LIMIT, null);

    expect(resolved).toEqual(projectIndexKey(OVER_TUPLE_LIMIT));
    expect(countProjected(resolved)).toBe(1);
  });

  it("still counts a projection when the stored row already holds the projected key", () => {
    const projected = projectIndexKey(OVER_TUPLE_LIMIT).value;

    expect(resolveStoredIndexKey(OVER_TUPLE_LIMIT, projected)).toEqual({
      value: projected,
      projected: true,
    });
  });

  it("leaves a value inside the budget alone whether or not a row exists", () => {
    expect(
      resolveStoredIndexKey(REALISTIC_CONTENT_HASH, REALISTIC_CONTENT_HASH)
    ).toEqual({ value: REALISTIC_CONTENT_HASH, projected: false });
    expect(resolveStoredIndexKey(REALISTIC_CONTENT_HASH, null)).toEqual({
      value: REALISTIC_CONTENT_HASH,
      projected: false,
    });
  });
});

describe("ISS-8254 — a long value's projected output replayed as a raw identity", () => {
  const PROJECTED_OF_LONG = projectIndexKey(OVER_TUPLE_LIMIT).value;

  it("is a value the wire actually accepts, which is what makes this reachable", () => {
    expect(PROJECTED_OF_LONG).not.toContain("/");
    expect(PROJECTED_OF_LONG).toContain(INDEX_KEY_PROJECTION_MARKER);
  });

  it("does not resolve to the same stored key as the long value it came from", () => {
    expect(projectIndexKey(PROJECTED_OF_LONG).value).not.toBe(
      projectIndexKey(OVER_TUPLE_LIMIT).value
    );
  });

  it("is itself projected, even though it is inside the byte budget", () => {
    const replayed = projectIndexKey(PROJECTED_OF_LONG);

    expect(Buffer.byteLength(PROJECTED_OF_LONG, "utf8")).toBeLessThanOrEqual(
      INDEX_KEY_MAX_BYTES
    );
    expect(replayed.projected).toBe(true);
    expect(replayed.value).not.toBe(PROJECTED_OF_LONG);
  });

  it("is never offered back as a legacy raw candidate", () => {
    const candidates = indexKeyCandidates(PROJECTED_OF_LONG);

    expect(candidates).not.toContain(PROJECTED_OF_LONG);
    expect(candidates).toEqual([projectIndexKey(PROJECTED_OF_LONG).value]);
  });

  it("cannot be adopted as a stored key by resolveStoredIndexKey", () => {
    const resolved = resolveStoredIndexKey(
      PROJECTED_OF_LONG,
      indexKeyCandidates(PROJECTED_OF_LONG)[0]
    );

    expect(resolved.value).not.toBe(PROJECTED_OF_LONG);
    expect(resolved.value).toBe(projectIndexKey(PROJECTED_OF_LONG).value);
  });

  it("keeps the long value's own lookup intact — both candidates, unchanged key", () => {
    expect(projectIndexKey(OVER_TUPLE_LIMIT).value).toBe(PROJECTED_OF_LONG);
    expect(indexKeyCandidates(OVER_TUPLE_LIMIT)).toEqual([
      PROJECTED_OF_LONG,
      OVER_TUPLE_LIMIT,
    ]);
  });

  it("separates two different long values whose projections are both replayed", () => {
    const otherLong = `${OVER_TUPLE_LIMIT}-other`;

    expect(projectIndexKey(projectIndexKey(otherLong).value).value).not.toBe(
      projectIndexKey(PROJECTED_OF_LONG).value
    );
  });
});

describe("ISS-8254 — a legacy raw identity containing the marker", () => {
  const LEGACY_CONTAINING_MARKER = `foo${INDEX_KEY_PROJECTION_MARKER}bar`;

  it("is still offered back as a legacy raw candidate", () => {
    const candidates = indexKeyCandidates(LEGACY_CONTAINING_MARKER);

    expect(candidates).toContain(LEGACY_CONTAINING_MARKER);
    expect(candidates).toEqual([
      projectIndexKey(LEGACY_CONTAINING_MARKER).value,
      LEGACY_CONTAINING_MARKER,
    ]);
  });

  it("keeps its existing key when the lookup finds that legacy row", () => {
    const resolved = resolveStoredIndexKey(
      LEGACY_CONTAINING_MARKER,
      LEGACY_CONTAINING_MARKER
    );

    expect(resolved.value).toBe(LEGACY_CONTAINING_MARKER);
    expect(resolved.projected).toBe(false);
  });

  it("is unreachable by any other value's projection, which is why adopting it is safe", () => {
    for (const source of [
      OVER_TUPLE_LIMIT,
      MULTIBYTE_OVER_LIMIT,
      `${OVER_TUPLE_LIMIT}-other`,
      LEGACY_CONTAINING_MARKER,
    ]) {
      expect(projectIndexKey(source).value).not.toBe(LEGACY_CONTAINING_MARKER);
    }
  });

  it("is still PROJECTED on the write side — reservation stays broad", () => {
    expect(isReservedIndexKey(LEGACY_CONTAINING_MARKER)).toBe(true);
    expect(projectIndexKey(LEGACY_CONTAINING_MARKER).projected).toBe(true);
    expect(projectIndexKey(LEGACY_CONTAINING_MARKER).value).not.toBe(
      LEGACY_CONTAINING_MARKER
    );
  });

  it("does not extend the same courtesy to a real captured projection", () => {
    const captured = projectIndexKey(OVER_TUPLE_LIMIT).value;

    expect(indexKeyCandidates(captured)).not.toContain(captured);
    expect(indexKeyCandidates(LEGACY_CONTAINING_MARKER)).toContain(
      LEGACY_CONTAINING_MARKER
    );
  });
});

describe("isReservedIndexKey", () => {
  it("accepts the values these columns really carry", () => {
    expect(isReservedIndexKey(REALISTIC_CONTENT_HASH)).toBe(false);
    expect(isReservedIndexKey(LONGEST_REAL_REPOSITORY)).toBe(false);
    expect(isReservedIndexKey("claude-code")).toBe(false);
    expect(isReservedIndexKey("")).toBe(false);
  });

  it("reserves anything carrying the marker, at any length or position", () => {
    expect(isReservedIndexKey(projectIndexKey(OVER_TUPLE_LIMIT).value)).toBe(
      true
    );
    expect(isReservedIndexKey(INDEX_KEY_PROJECTION_MARKER)).toBe(true);
    expect(isReservedIndexKey(`a${INDEX_KEY_PROJECTION_MARKER}b`)).toBe(true);
  });
});

describe("storedIndexKeyCandidates", () => {
  it("offers a projected stored key as ITSELF, never re-projected", () => {
    const stored = projectIndexKey(OVER_TUPLE_LIMIT).value;

    expect(storedIndexKeyCandidates(stored)).toEqual([stored]);
    expect(storedIndexKeyCandidates(stored)).not.toContain(
      projectIndexKey(stored).value
    );
    expect(projectIndexKey(stored).value).not.toBe(stored);
  });

  it("offers the projection too for a stored key still held raw", () => {
    expect(storedIndexKeyCandidates(OVER_TUPLE_LIMIT)).toEqual([
      OVER_TUPLE_LIMIT,
      projectIndexKey(OVER_TUPLE_LIMIT).value,
    ]);
  });

  it("degenerates to one candidate for the values these columns really carry", () => {
    for (const value of [
      REALISTIC_CONTENT_HASH,
      LONGEST_REAL_REPOSITORY,
      "claude-code",
    ]) {
      expect(storedIndexKeyCandidates(value)).toEqual([value]);
    }
  });

  it("keeps a legacy raw key that merely CONTAINS the marker reachable", () => {
    const legacy = `foo${INDEX_KEY_PROJECTION_MARKER}bar`;

    expect(storedIndexKeyCandidates(legacy)).toContain(legacy);
    expect(storedIndexKeyCandidates(legacy)).toContain(
      projectIndexKey(legacy).value
    );
  });
});
