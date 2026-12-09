import { createHash } from "node:crypto";
import {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it } from "vitest";
import {
  buildSessionTrace,
  findSpanById,
  flattenSpans,
} from "../build-session-trace";
import type {
  SessionTraceInvocation,
  SessionTraceSpan,
} from "../session-trace-node";

/*
 * ISS-14847: a span's ancestry is derived on demand from parent links rather
 * than copied into every span. These tests pin (1) that the built trace is
 * byte-identical to the eager-copy builder over a seeded corpus of forests with
 * duplicate component keys, parent cycles, dangling parents and unplaced rows;
 * and (2) that no span holds a materialised ancestor list while the deepest
 * span of a 10,000-deep chain still yields its complete ancestry.
 */

const ORIGIN = Date.parse("2026-08-20T14:00:00.000Z");

/**
 * SHA-256 of the corpus traces, recorded from the eager-copy builder on
 * origin/main 7f6eb2b53b before ancestry became derived.
 */
const CORPUS_TRACE_SHA256 =
  "6b5accab2c09974e6d6489a324e9446a2a254cab278766f9d47edf6565b8f60b";

describe("ISS-14847: derived ancestry keeps the trace byte-identical", () => {
  it("matches the eager-copy builder over a seeded corpus", () => {
    const traces = buildCorpus().map((rows) => buildSessionTrace(rows));
    const digest = createHash("sha256")
      .update(JSON.stringify(traces, withAncestry))
      .digest("hex");
    expect(digest).toBe(CORPUS_TRACE_SHA256);
  });
});

describe("ISS-14847: ancestry is not materialised per span", () => {
  const DEPTH = 10_000;
  const chain = Array.from({ length: DEPTH }, (_, index) =>
    row(`n${index}`, index, {
      ...(index === 0 ? {} : { parentExternalInvocationId: `n${index - 1}` }),
      // Duplicate names: ancestry is by component key, so repeats must survive.
      componentKey: `k${index % 3}`,
      durationMs: 1,
    })
  );

  it("holds no copied ancestor list on any span of a 10,000-deep chain", () => {
    const spans = flattenSpans(buildSessionTrace(chain).roots);
    const retained = spans.reduce(
      (total, span) => total + retainedAncestryLength(span),
      0
    );
    // The eager copy retained DEPTH x (DEPTH - 1) / 2 = 49,995,000 entries.
    expect(retained).toBe(0);
  });

  it("still yields the deepest span's complete ordered ancestry", () => {
    const trace = buildSessionTrace(chain);
    const deepest = findSpanById(trace.roots, `n${DEPTH - 1}`);
    expect(deepest?.depth).toBe(DEPTH - 1);
    expect(deepest?.ancestry).toStrictEqual(
      Array.from({ length: DEPTH - 1 }, (_, index) => `k${index % 3}`)
    );
  });
});

/**
 * Serialise a span with `ancestry` in the key position the stored array held,
 * whether the builder stores it or derives it.
 */
function withAncestry(_key: string, value: unknown): unknown {
  if (!isSpan(value)) {
    return value;
  }
  const { invocation, depth, ancestry, ...rest } = {
    ...value,
    ancestry: value.ancestry,
  };
  return { invocation, depth, ancestry, ...rest };
}

function isSpan(value: unknown): value is SessionTraceSpan {
  return (
    typeof value === "object" &&
    value !== null &&
    "invocation" in value &&
    "children" in value
  );
}

function retainedAncestryLength(span: SessionTraceSpan): number {
  const descriptor = Object.getOwnPropertyDescriptor(span, "ancestry");
  return Array.isArray(descriptor?.value) ? descriptor.value.length : 0;
}

function row(
  id: string,
  offsetMs: number | null,
  overrides: Partial<SessionTraceInvocation> = {}
): SessionTraceInvocation {
  return {
    externalInvocationId: id,
    kind: AgentComponentInvocationKind.Tool,
    componentKey: id,
    sequence: Number(id.replace(/\D/g, "")) || 0,
    invokedAt:
      offsetMs === null ? null : new Date(ORIGIN + offsetMs).toISOString(),
    attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.TranscriptSnapshot,
    ...overrides,
  };
}

/**
 * Deterministic PRNG (Park-Miller) so the corpus, and therefore the digest, is
 * stable.
 */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function corpusRow(
  random: () => number,
  index: number,
  size: number
): SessionTraceInvocation {
  const parent = Math.floor(random() * (size + 2)) - 1;
  const offset = random() < 0.1 ? null : Math.floor(random() * 50) * 100;
  return row(`n${index}`, offset, {
    componentKey: `key-${Math.floor(random() * 5)}`,
    sequence: Math.floor(random() * size),
    ...(parent >= 0 && parent !== index
      ? { parentExternalInvocationId: `n${parent}` }
      : {}),
    ...(random() < 0.5 ? { durationMs: Math.floor(random() * 2000) } : {}),
    ...(random() < 0.3 ? { succeeded: random() < 0.5 } : {}),
    ...(random() < 0.4 ? { estimatedCost: Math.floor(random() * 100) } : {}),
  });
}

function buildCorpus(): SessionTraceInvocation[][] {
  const random = seededRandom(14_847);
  return Array.from({ length: 80 }, () => {
    const size = 1 + Math.floor(random() * 40);
    return Array.from({ length: size }, (_, index) =>
      corpusRow(random, index, size)
    );
  });
}
