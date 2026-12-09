import { MAX_CANDIDATE_REQUEST_KEYS } from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import { requestKeyFor } from "../request-key";
import type { NormalizedToolUse } from "../types";
import { createAccumulator } from "./codex-accumulator";
import {
  awaitRequest,
  bindNestedCall,
  codexResponseIdScheme,
  recordTokenUsageRecord,
} from "./codex-request-binding";

const key = (id: string) => requestKeyFor(codexResponseIdScheme, id);

function tool(extra: Partial<NormalizedToolUse> = {}): NormalizedToolUse {
  return {
    name: "t",
    timestamp: "2026-10-20T12:00:00.000Z",
    input: {},
    ...extra,
  };
}

function withOpen(...outers: NormalizedToolUse[]) {
  const acc = createAccumulator();
  outers.forEach((outer, index) => {
    acc.toolUses.push(outer);
    acc.toolCallIndex.set(`call_${index}`, index);
  });
  return acc;
}

describe("recordTokenUsageRecord", () => {
  it("reads the response id from a payload or from the record itself", () => {
    const wrapped = createAccumulator();
    const first = tool();
    awaitRequest(wrapped, first);
    recordTokenUsageRecord(wrapped, { payload: { response_id: "r1" } });
    expect(first.requestKey).toBe(key("r1"));
    expect(wrapped.responsesSinceUsage).toEqual(["r1"]);
    expect(wrapped.callsAwaitingRequest).toEqual([]);

    const bare = createAccumulator();
    const second = tool();
    awaitRequest(bare, second);
    recordTokenUsageRecord(bare, { response_id: "r2" });
    expect(second.requestKey).toBe(key("r2"));
  });

  it("marks waiting calls unresolved when the record has no response id", () => {
    const acc = createAccumulator();
    const outer = tool();
    const keyed = tool({ requestKey: "kept" });
    const nested = tool({ candidateRequestKeys: ["old"] });
    const otherOuter = tool();
    const otherNested = tool();
    awaitRequest(acc, outer);
    awaitRequest(acc, keyed);
    acc.candidatesAwaitingRequest.push(
      { outer, nested },
      { outer: otherOuter, nested: otherNested }
    );

    recordTokenUsageRecord(acc, {});

    expect(outer.requestUnresolved).toBe(true);
    expect(keyed.requestUnresolved).toBeUndefined();
    expect(keyed.requestKey).toBe("kept");
    expect(nested.requestUnresolved).toBe(true);
    expect(nested.candidateRequestKeys).toBeUndefined();
    expect(otherNested.requestUnresolved).toBeUndefined();
    expect(acc.candidatesAwaitingRequest).toEqual([
      { outer: otherOuter, nested: otherNested },
    ]);
    expect(acc.callsAwaitingRequest).toEqual([]);
    expect(acc.responsesSinceUsage).toEqual([]);
  });

  it("gives waiting nested calls a candidate and keeps those of other outers", () => {
    const acc = createAccumulator();
    const outer = tool();
    const nested = tool();
    const otherOuter = tool();
    const otherNested = tool();
    awaitRequest(acc, outer);
    acc.candidatesAwaitingRequest.push(
      { outer, nested },
      { outer: otherOuter, nested: otherNested }
    );

    recordTokenUsageRecord(acc, { response_id: "r1" });

    expect(nested.candidateRequestKeys).toEqual([key("r1")]);
    expect(otherNested.candidateRequestKeys).toBeUndefined();
    expect(acc.candidatesAwaitingRequest).toEqual([
      { outer: otherOuter, nested: otherNested },
    ]);
  });

  it("keeps a request key a waiting call already has", () => {
    const acc = createAccumulator();
    const keyed = tool({ requestKey: "kept" });
    awaitRequest(acc, keyed);
    recordTokenUsageRecord(acc, { response_id: "r1" });
    expect(keyed.requestKey).toBe("kept");
  });

  it("adds no candidate that is a repeat or follows an unresolved mark", () => {
    const acc = createAccumulator();
    const outer = tool();
    const repeat = tool({ candidateRequestKeys: [key("r1")] });
    const unresolved = tool({ requestUnresolved: true });
    awaitRequest(acc, outer);
    acc.candidatesAwaitingRequest.push(
      { outer, nested: repeat },
      { outer, nested: unresolved }
    );
    recordTokenUsageRecord(acc, { response_id: "r1" });
    expect(repeat.candidateRequestKeys).toEqual([key("r1")]);
    expect(unresolved.candidateRequestKeys).toBeUndefined();
  });

  it("sorts candidates and marks the call unresolved past the cap", () => {
    const acc = createAccumulator();
    const outer = tool();
    const nested = tool({ candidateRequestKeys: [key("z")] });
    awaitRequest(acc, outer);
    acc.candidatesAwaitingRequest.push({ outer, nested });
    recordTokenUsageRecord(acc, { response_id: "a" });
    expect(nested.candidateRequestKeys).toEqual([key("a"), key("z")]);

    const full = tool({
      candidateRequestKeys: Array.from(
        { length: MAX_CANDIDATE_REQUEST_KEYS },
        (_, i) => `k${i}`
      ),
    });
    awaitRequest(acc, outer);
    acc.candidatesAwaitingRequest.push({ outer, nested: full });
    recordTokenUsageRecord(acc, { response_id: "over" });
    expect(full.requestUnresolved).toBe(true);
    expect(full.candidateRequestKeys).toBeUndefined();
  });
});

describe("bindNestedCall", () => {
  it("binds nothing when no call is open", () => {
    const acc = withOpen(tool());
    acc.completedCallIds.add("call_0");
    const nested = tool();
    bindNestedCall(acc, nested);
    expect(nested.requestKey).toBeUndefined();
    expect(acc.callsAwaitingRequest).toEqual([]);
  });

  it("takes the request of the one open call", () => {
    const acc = withOpen(tool({ requestKey: "k" }));
    const nested = tool();
    bindNestedCall(acc, nested);
    expect(nested.requestKey).toBe("k");
  });

  it("waits with an open call that is itself waiting", () => {
    const outer = tool();
    const acc = withOpen(outer);
    awaitRequest(acc, outer);
    const nested = tool();
    bindNestedCall(acc, nested);
    expect(acc.callsAwaitingRequest).toEqual([outer, nested]);
    expect(nested.requestKey).toBeUndefined();
  });

  it("does not wait with an open call nobody is binding", () => {
    const acc = withOpen(tool());
    bindNestedCall(acc, tool());
    expect(acc.callsAwaitingRequest).toEqual([]);
  });

  it("collects candidates across open calls, recorded now and pending later", () => {
    const waiting = tool();
    const idle = tool();
    const acc = withOpen(tool({ requestKey: "k" }), waiting, idle);
    awaitRequest(acc, waiting);
    const nested = tool();

    bindNestedCall(acc, nested);

    expect(nested.requestKey).toBeUndefined();
    expect(nested.candidateRequestKeys).toEqual(["k"]);
    expect(acc.candidatesAwaitingRequest).toEqual([{ outer: waiting, nested }]);
  });
});
