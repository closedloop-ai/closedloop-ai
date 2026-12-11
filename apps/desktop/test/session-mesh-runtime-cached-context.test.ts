import { afterEach, describe, expect, it } from "vitest";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isInboxGet,
  meshDelivery,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const messageId = "5e1f0c2a-0000-4000-8000-000000000015";
const summary = "peer request for this session";

afterEach(() => {
  disposeMeshHarnesses();
});

function harnessWithMessage() {
  const h = createMeshHarness();
  h.state.inboxFor = (agentId) =>
    agentId === "claude:session-1"
      ? [meshDelivery({ id: messageId, recipientAgentId: agentId, summary })]
      : [];
  return h;
}

describe("AC-015 a composed message stays cached until a hook takes it", () => {
  it("a later failed read keeps the cached message for the next hook", async () => {
    const h = harnessWithMessage();
    let inboxReads = 0;
    h.state.respond = (request) => {
      if (isInboxGet(request)) {
        inboxReads += 1;
        if (inboxReads === 2) {
          throw new Error(
            "TimeoutError: The operation was aborted due to timeout"
          );
        }
      }
      return undefined;
    };
    const runtime = h.runtime();
    const first = runtime.handle(sessionEvent("SessionStart"));
    const second = runtime.handle(sessionEvent("UserPromptSubmit"));
    expect(await first).toEqual({});
    expect(await second).toEqual({});
    await runtime.whenIdle();
    expect(inboxReads).toBe(2);

    const next = await runtime.handle(
      sessionEvent("PreToolUse", "session-1", { tool_name: "Edit" })
    );
    expect(next.additionalContext).toContain(summary);
    expect(next.receipt).toBeTypeOf("string");
  });

  it("a hook parked for context is still answered when its read fails", async () => {
    const h = harnessWithMessage();
    h.state.respond = (request) => {
      if (isInboxGet(request)) {
        throw new Error(
          "TimeoutError: The operation was aborted due to timeout"
        );
      }
      return undefined;
    };
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    const parked = runtime.handle(sessionEvent("AwaitContext"));
    await runtime.whenIdle();
    expect(await parked).toEqual({ awaitContext: false });
  });

  it("a tool event that does no work still hands over the cached message", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const reads = h.count(isInboxGet);

    const idle = await runtime.handle(
      sessionEvent("PostToolUse", "session-1", {
        tool_name: "Bash",
        tool_input: { command: "ls -la" },
        tool_response: { stdout: "", stderr: "" },
      })
    );
    expect(idle.additionalContext).toContain(summary);
    expect(idle.receipt).toBeTypeOf("string");
    await runtime.whenIdle();
    expect(h.count(isInboxGet)).toBe(reads);
    expect(h.resolveWorkspace).toHaveBeenCalledTimes(1);
  });
});

const idleShell = () =>
  sessionEvent("PostToolUse", "session-1", {
    tool_name: "Bash",
    tool_input: { command: "ls -la" },
    tool_response: { stdout: "", stderr: "" },
  });

const isDisposition = (request: { method: string; path: string }) =>
  request.method === "POST" &&
  request.path === "/session-mesh/inbox/disposition";

describe("AC-015 a context holding messages stays cached until its receipt is confirmed", () => {
  it("a take nobody confirms (the handler missed its window) leaves the same context and receipt for the next take", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    const lost = await runtime.handle(idleShell());
    const next = await runtime.handle(idleShell());
    expect(lost.additionalContext).toContain(summary);
    expect(next).toEqual(lost);
    expect(Object.keys(h.ledger().receipts)).toEqual([lost.receipt]);
  });

  it("confirming the receipt removes it, and a second confirmation sends no second delivery", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const first = await runtime.handle(idleShell());
    const again = await runtime.handle(idleShell());
    expect(again.receipt).toBe(first.receipt);

    for (const _print of [first, again]) {
      await runtime.handle(
        sessionEvent("ContextDelivered", "session-1", {
          receipt: first.receipt,
        })
      );
      await runtime.whenIdle();
    }
    expect(await runtime.handle(idleShell())).toEqual({});
    expect(h.count(isDisposition)).toBe(1);
    expect(h.ledger().receipts).toEqual({});
  });

  it("a newer read replaces the kept context", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const kept = await runtime.handle(idleShell());

    expect(await runtime.handle(sessionEvent("UserPromptSubmit"))).toEqual(
      kept
    );
    await runtime.whenIdle();
    const newer = await runtime.handle(idleShell());
    expect(newer.additionalContext).toContain(summary);
    expect(newer.receipt).toBeTypeOf("string");
    expect(newer.receipt).not.toBe(kept.receipt);
  });

  it("a roster-only context is still taken once", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const held = await runtime.handle(idleShell());
    expect(await runtime.handle(idleShell())).toEqual(held);

    await runtime.handle(
      sessionEvent("ContextDelivered", "session-1", { receipt: held.receipt })
    );
    await runtime.handle(sessionEvent("UserPromptSubmit"));
    await runtime.whenIdle();
    const roster = await runtime.handle(idleShell());
    expect(roster.additionalContext).toContain("Live peers:");
    expect(roster.additionalContext).not.toContain(summary);
    expect(roster.receipt).toBeUndefined();
    expect(await runtime.handle(idleShell())).toEqual({});
  });
});

describe("AC-015 the AwaitContext long-poll keeps a context holding messages too (Fable review F1)", () => {
  it("a long-poll take leaves the context and its receipt cached", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    const polled = await runtime.handle(sessionEvent("AwaitContext"));
    expect(polled.additionalContext).toContain(summary);
    expect(await runtime.handle(idleShell())).toEqual(polled);
    expect(Object.keys(h.ledger().receipts)).toEqual([polled.receipt]);
  });

  it("a context handed to a parked long-poll stays cached for the next hook", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    const parked = runtime.handle(sessionEvent("AwaitContext"));
    await runtime.whenIdle();
    const handed = await parked;
    expect(handed.additionalContext).toContain(summary);
    expect(await runtime.handle(idleShell())).toEqual(handed);
  });

  it("a roster-only context handed to a parked long-poll is not cached", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    const parked = runtime.handle(sessionEvent("AwaitContext"));
    await runtime.whenIdle();
    const handed = await parked;
    expect(handed.additionalContext).toContain("Live peers:");
    expect(handed.receipt).toBeUndefined();
    expect(await runtime.handle(idleShell())).toEqual({});
  });
});

describe("AC-015 a printed context leaves the cache when its hook reports it (Fable review F3)", () => {
  it("ContextDelivered drops the cached context at once; the confirmation still runs on the lane", async () => {
    const h = harnessWithMessage();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const printed = await runtime.handle(idleShell());

    const delivered = runtime.handle(
      sessionEvent("ContextDelivered", "session-1", {
        receipt: printed.receipt,
      })
    );
    const next = runtime.handle(idleShell());
    expect(await delivered).toEqual({});
    expect(await next).toEqual({});

    await runtime.whenIdle();
    expect(h.ledger().receipts).toEqual({});
    expect(h.count(isDisposition)).toBe(1);
  });
});
