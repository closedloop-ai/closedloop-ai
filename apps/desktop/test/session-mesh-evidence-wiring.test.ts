import { SessionMeshEvidenceArm } from "@repo/api/src/types/session-mesh-evidence";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SessionMeshEvidenceObserver } from "../src/main/session-mesh/session-mesh-evidence-observer.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  identityA,
  meshCwd,
  meshDelivery,
  meshEvent,
  sessionEvent,
  sourceKeyOf,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const MESSAGE = "0b9f5a52-7a4c-4b3e-9d61-1f7c2d0c9a01";
const SUBJECT = "src/shared.ts";
const OTHER = "src/recipient-only.ts";
const CLAIM_EXPIRES_AT = "2026-09-01T01:00:00.000Z";
const AGENT_KEY = `${sourceKeyOf(identityA)}:claude:session-1`;

afterEach(() => {
  vi.restoreAllMocks();
  disposeMeshHarnesses();
});

function overlappingInbox(relevance: Record<string, unknown>) {
  return () => [
    meshDelivery({
      id: MESSAGE,
      recipientAgentId: "claude:session-1",
      summary: `Working ${SUBJECT}`,
      relevance,
      paths: [SUBJECT],
      expiresAt: CLAIM_EXPIRES_AT,
    }),
  ];
}

describe("the hook pipeline feeds the evidence observer's tool stream", () => {
  it("observes an edit event, scoped to the account and the agent", async () => {
    const observeTool = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "observeTool"
    );
    const harness = createMeshHarness();
    const runtime = harness.runtime();

    await runtime.handle(
      sessionEvent("PreToolUse", "session-1", {
        tool_name: "Edit",
        tool_input: { file_path: SUBJECT },
      })
    );
    await runtime.whenIdle();

    expect(observeTool).toHaveBeenCalledWith(
      expect.objectContaining({
        agentKey: AGENT_KEY,
        toolName: "Edit",
        files: [SUBJECT],
        workspaceRoot: meshCwd,
      })
    );
  });

  it("reports completion as unobserved, because only PreToolUse is installed", async () => {
    const observeTool = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "observeTool"
    );
    const harness = createMeshHarness();
    const runtime = harness.runtime();

    await runtime.handle(
      sessionEvent("PreToolUse", "session-1", {
        tool_name: "Write",
        tool_input: { file_path: SUBJECT },
      })
    );
    await runtime.whenIdle();

    expect(observeTool).toHaveBeenCalledTimes(1);
    const [observed] = observeTool.mock.calls[0];
    expect("completed" in observed).toBe(false);
  });

  it("does not forward the SendMessage mirror's own text as observed subjects", async () => {
    const observeTool = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "observeTool"
    );
    const harness = createMeshHarness();
    const runtime = harness.runtime();

    await runtime.handle(
      sessionEvent("PreToolUse", "session-1", {
        tool_name: "SendMessage",
        tool_input: { to: "sibling", summary: `relaying ${SUBJECT}` },
      })
    );
    await runtime.whenIdle();

    expect(observeTool).toHaveBeenCalledTimes(1);
    expect(observeTool.mock.calls[0][0].text).toBe("");
  });
});

describe("a confirmed receipt records the delivery against the server's verdict", () => {
  it("records the overlapping subject, the claim window and a placebo", async () => {
    const recordDelivery = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "recordDelivery"
    );
    const harness = createMeshHarness();
    harness.state.inboxFor = overlappingInbox({ pathOverlap: [SUBJECT] });
    const runtime = harness.runtime();

    await runtime.handle(
      sessionEvent("PreToolUse", "session-1", {
        tool_name: "Edit",
        tool_input: { file_path: OTHER },
      })
    );
    await runtime.whenIdle();
    const context = await runtime.handle(sessionEvent("AwaitContext"));
    await runtime.handle(
      meshEvent("ContextDelivered", { receipt: context.receipt })
    );
    await runtime.whenIdle();

    expect(recordDelivery).toHaveBeenCalledWith({
      agentKey: AGENT_KEY,
      messageId: MESSAGE,
      subject: SUBJECT,
      placebo: OTHER,
      arm: SessionMeshEvidenceArm.Delivered,
      claimExpiresAt: Date.parse(CLAIM_EXPIRES_AT),
      intentBeforeDelivery: true,
    });
  });

  it("carries the server's empty overlap through as no demonstrated intent", async () => {
    const recordDelivery = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "recordDelivery"
    );
    const harness = createMeshHarness();
    harness.state.inboxFor = overlappingInbox({ pathOverlap: [] });
    const runtime = harness.runtime();

    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const context = await runtime.handle(sessionEvent("AwaitContext"));
    await runtime.handle(
      meshEvent("ContextDelivered", { receipt: context.receipt })
    );
    await runtime.whenIdle();

    expect(recordDelivery).toHaveBeenCalledWith(
      expect.objectContaining({ subject: SUBJECT, intentBeforeDelivery: false })
    );
  });

  it("records nothing for a message that named no repository path", async () => {
    const recordDelivery = vi.spyOn(
      SessionMeshEvidenceObserver.prototype,
      "recordDelivery"
    );
    const harness = createMeshHarness();
    harness.state.inboxFor = () => [
      meshDelivery({
        id: MESSAGE,
        recipientAgentId: "claude:session-1",
        summary: "no subject anywhere",
      }),
    ];
    const runtime = harness.runtime();

    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const context = await runtime.handle(sessionEvent("AwaitContext"));
    await runtime.handle(
      meshEvent("ContextDelivered", { receipt: context.receipt })
    );
    await runtime.whenIdle();

    expect(recordDelivery).not.toHaveBeenCalled();
  });

  it("persists the seeds on the receipt, so a restart still has the verdict", async () => {
    const harness = createMeshHarness();
    harness.state.inboxFor = overlappingInbox({ pathOverlap: [SUBJECT] });
    const runtime = harness.runtime();

    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    await runtime.handle(sessionEvent("AwaitContext"));

    expect(Object.values(harness.ledger().receipts)[0]?.evidence).toEqual({
      [MESSAGE]: {
        subject: SUBJECT,
        placebo: null,
        intentBeforeDelivery: true,
        claimExpiresAt: Date.parse(CLAIM_EXPIRES_AT),
      },
    });
  });
});
