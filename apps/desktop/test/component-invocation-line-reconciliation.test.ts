import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  reportInvocationLineReconciliation,
  storedDiffDelta,
} from "../src/main/database/component-invocation-line-reconciliation.js";
import type { AgentComponentInvocationCandidate } from "../src/main/database/component-invocation-row-writer.js";

function candidate(
  providerToolUseId: string | null,
  linesAdded: number | null,
  linesRemoved: number | null
): AgentComponentInvocationCandidate {
  return {
    providerToolUseId,
    linesAdded,
    linesRemoved,
  } as unknown as AgentComponentInvocationCandidate;
}

function session(
  toolUses: {
    diffDelta?: { add: number; del: number } | null;
    providerToolUseId?: string;
    id?: string;
  }[]
): NormalizedSession {
  return {
    sessionId: "session-1",
    toolUses,
    diffStats: { linesAdded: 100, linesRemoved: 50 },
  } as unknown as NormalizedSession;
}

function capture(
  s: NormalizedSession,
  candidates: AgentComponentInvocationCandidate[]
): string {
  const lines: string[] = [];
  reportInvocationLineReconciliation(s, candidates, (m) => lines.push(m));
  if (lines.length !== 1) {
    throw new Error(
      `expected exactly one reconciliation line, got ${lines.length}`
    );
  }
  return lines[0] as string;
}

const ONE_UNJOINABLE = /1 unjoinable mutating call\(s\)/;
const ZERO_UNJOINABLE = /0 unjoinable mutating call\(s\)/;
const ATTRIBUTED_TEN_TWO = /attributed \+10\/-2 across 1 invocation\(s\)/;
const RESIDUAL_UNKNOWN = /residual unknown \(session reported no diffStats\)/;

describe("reportInvocationLineReconciliation", () => {
  it("counts an id-less mutating call ONCE, not once per scan", () => {
    const line = capture(session([{ diffDelta: { add: 7, del: 3 } }]), [
      candidate(null, 7, 3),
    ]);
    assert.match(line, ONE_UNJOINABLE);
  });

  it("still counts a call whose delta the candidate REFUSED", () => {
    const line = capture(session([{ diffDelta: { add: 1.5, del: 0 } }]), [
      candidate(null, null, null),
    ]);
    assert.match(line, ONE_UNJOINABLE);
  });

  it("attributes a joinable call rather than counting it unjoinable", () => {
    const line = capture(
      session([
        { diffDelta: { add: 10, del: 2 }, providerToolUseId: "toolu_a" },
      ]),
      [candidate("toolu_a", 10, 2)]
    );
    assert.match(line, ATTRIBUTED_TEN_TWO);
    assert.match(line, ZERO_UNJOINABLE);
  });

  it("reports the residual as unknown when the session has no diffStats", () => {
    const s = {
      sessionId: "session-1",
      toolUses: [
        { diffDelta: { add: 4, del: 1 }, providerToolUseId: "toolu_a" },
      ],
      diffStats: null,
    } as unknown as NormalizedSession;
    assert.match(capture(s, [candidate("toolu_a", 4, 1)]), RESIDUAL_UNKNOWN);
  });
});

describe("storedDiffDelta", () => {
  it("folds the flat data.diffDelta a writer produces", () => {
    assert.deepEqual(storedDiffDelta({ diffDelta: { add: 7, del: 2 } }), {
      add: 7,
      del: 2,
    });
  });

  it("ignores a delta that sits only under tool_input", () => {
    assert.equal(
      storedDiffDelta({ tool_input: { diffDelta: { add: 7, del: 2 } } }),
      undefined
    );
  });

  it("returns undefined when the row records no delta at all", () => {
    assert.equal(storedDiffDelta({}), undefined);
    assert.equal(storedDiffDelta(null), undefined);
  });

  it("refuses a delta whose halves are not both numbers", () => {
    assert.equal(
      storedDiffDelta({ diffDelta: { add: 7, del: "2" } }),
      undefined
    );
  });
});
