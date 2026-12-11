import { describe, expect, it } from "vitest";
import type { TraceTextAnchor } from "../comment";
import {
  TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH,
  TRACE_COMMENT_ID_MAX_LENGTH,
  traceTextAnchorSchema,
} from "../comment";

const MAXIMAL_ANCHOR: TraceTextAnchor = {
  traceId: "trace-9f2c",
  turnId: "turn-004",
  row: 12,
  selectedText: "the collector dropped the session",
  sourceText: "…and then the collector dropped the session on retry…",
  startOffset: 8,
  endOffset: 41,
  sessionId: "sess-7731",
  actor: { name: "claude", human: "marisol" },
};

const MINIMAL_ANCHOR: TraceTextAnchor = {
  traceId: "trace-9f2c",
  turnId: "turn-004",
  row: 0,
  selectedText: "x",
  sourceText: "x",
  startOffset: 0,
  endOffset: 1,
};

describe("traceTextAnchorSchema round-trip", () => {
  it("round-trips a maximal anchor with every optional field intact", () => {
    const parsed = traceTextAnchorSchema.parse(MAXIMAL_ANCHOR);
    expect(parsed).toEqual(MAXIMAL_ANCHOR);
  });

  it("keeps absent optionals OMITTED rather than materializing them as null", () => {
    const parsed = traceTextAnchorSchema.parse(MINIMAL_ANCHOR);
    expect(Object.hasOwn(parsed, "sessionId")).toBe(false);
    expect(Object.hasOwn(parsed, "actor")).toBe(false);
  });

  it("preserves an explicit null on the nullable optionals", () => {
    const parsed = traceTextAnchorSchema.parse({
      ...MINIMAL_ANCHOR,
      sessionId: null,
      actor: null,
    });
    expect(parsed.sessionId).toBeNull();
    expect(parsed.actor).toBeNull();
  });

  it("preserves nulls INSIDE a present actor", () => {
    const parsed = traceTextAnchorSchema.parse({
      ...MAXIMAL_ANCHOR,
      actor: { name: null, human: null },
    });
    expect(parsed.actor).toEqual({ name: null, human: null });
  });

  it("silently STRIPS an unknown field from a newer producer", () => {
    const parsed = traceTextAnchorSchema.parse({
      ...MAXIMAL_ANCHOR,
      anchorRevision: 3,
    });
    expect(parsed).toEqual(MAXIMAL_ANCHOR);
    expect(Object.hasOwn(parsed, "anchorRevision")).toBe(false);
  });

  it("rejects an inverted offset range", () => {
    const result = traceTextAnchorSchema.safeParse({
      ...MINIMAL_ANCHOR,
      startOffset: 9,
      endOffset: 4,
    });
    expect(result.success).toBe(false);
  });

  it("accepts an empty sourceText (only selectedText carries .min(1))", () => {
    const result = traceTextAnchorSchema.safeParse({
      ...MINIMAL_ANCHOR,
      selectedText: "x",
      sourceText: "",
      startOffset: 0,
      endOffset: 0,
    });
    expect(result.success).toBe(true);
  });

  it("does NOT enforce selectedText/sourceText coordinate consistency", () => {
    const inconsistent = {
      ...MINIMAL_ANCHOR,
      selectedText: "zzz",
      sourceText: "abcdef",
      startOffset: 0,
      endOffset: 3,
    };
    expect(traceTextAnchorSchema.safeParse(inconsistent).success).toBe(true);
  });
});

function accepts(anchor: unknown): boolean {
  return traceTextAnchorSchema.safeParse(anchor).success;
}

function withoutKey(key: keyof TraceTextAnchor): Record<string, unknown> {
  const partial: Record<string, unknown> = { ...MINIMAL_ANCHOR };
  Reflect.deleteProperty(partial, key);
  return partial;
}

describe("traceTextAnchorSchema rejects malformed input", () => {
  it("rejects a missing required field (truncated or corrupt persisted row)", () => {
    const required = [
      "traceId",
      "turnId",
      "row",
      "selectedText",
      "sourceText",
      "startOffset",
      "endOffset",
    ] as const;
    expect(required.map((key) => accepts(withoutKey(key)))).toEqual(
      required.map(() => false)
    );
  });

  it("rejects empty strings on the .min(1) identity fields", () => {
    expect(accepts({ ...MINIMAL_ANCHOR, traceId: "" })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, turnId: "" })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, selectedText: "" })).toBe(false);
  });

  it("rejects text and identifiers beyond their stored-size caps", () => {
    const overText = "x".repeat(TRACE_COMMENT_ANCHOR_TEXT_MAX_LENGTH + 1);
    const overId = "x".repeat(TRACE_COMMENT_ID_MAX_LENGTH + 1);
    expect(accepts({ ...MINIMAL_ANCHOR, selectedText: overText })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, sourceText: overText })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, traceId: overId })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, turnId: overId })).toBe(false);
  });

  it("rejects over-cap values on the OPTIONAL identifiers too", () => {
    const overId = "x".repeat(TRACE_COMMENT_ID_MAX_LENGTH + 1);
    expect(accepts({ ...MINIMAL_ANCHOR, sessionId: overId })).toBe(false);
    expect(
      accepts({ ...MINIMAL_ANCHOR, actor: { name: overId, human: null } })
    ).toBe(false);
    expect(
      accepts({ ...MINIMAL_ANCHOR, actor: { name: null, human: overId } })
    ).toBe(false);
  });

  it("rejects non-integer and negative row/offset values", () => {
    expect(accepts({ ...MINIMAL_ANCHOR, row: 1.5 })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, row: -1 })).toBe(false);
    expect(accepts({ ...MINIMAL_ANCHOR, startOffset: -1, endOffset: 0 })).toBe(
      false
    );
    expect(accepts({ ...MINIMAL_ANCHOR, startOffset: 0, endOffset: 2.5 })).toBe(
      false
    );
  });

  it("rejects a grossly malformed top-level value", () => {
    const values: unknown[] = [null, undefined, "anchor", 7, [], true];
    expect(values.map(accepts)).toEqual(values.map(() => false));
  });
});
