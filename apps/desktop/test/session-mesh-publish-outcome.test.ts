import {
  SESSION_MESH_PUBLISH_KEY_REUSED_CODE,
  SessionMeshForbiddenCode,
  SessionMeshPublishOrigin,
  SessionMeshRecipientOutcome,
  SessionMeshRecipientPresence,
} from "@repo/api/src/types/session-mesh";
import { afterEach, describe, expect, it } from "vitest";
import {
  SessionMeshCloudError,
  sessionMeshAbandonedOperationDetail,
} from "../src/main/session-mesh/session-mesh-outbox-policy.js";
import { deferred } from "./deferred.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  type MeshRequest,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";
const ABANDONED = "Session Mesh abandoned an operation after its one attempt:";
const NAMED = "claude:other-repository";
const LIVE = {
  presence: SessionMeshRecipientPresence.Live,
  expiresAt: "2026-09-01T00:01:30.000Z",
};

afterEach(() => {
  disposeMeshHarnesses();
});

function isMessagePost(request: MeshRequest): boolean {
  return request.method === "POST" && request.path === "/session-mesh/messages";
}

function envelope(data: unknown): Response {
  return Response.json({ success: true, data });
}

async function registeredRuntime() {
  const h = createMeshHarness();
  const runtime = h.runtime();
  await runtime.handle(sessionEvent("SessionStart"));
  await runtime.whenIdle();
  const publish = (payload: Record<string, unknown>, extra = {}) =>
    runtime.handle(
      sessionEvent("MeshCommand", "session-1", {
        operation: "publish",
        agentId: "claude:session-1",
        payload: {
          kind: "request",
          summary: "docker reservation",
          idempotencyKey: "direct-key",
          ...payload,
        },
        ...extra,
      })
    );
  return { h, runtime, publish };
}

async function publishAnsweredWith(
  answer: unknown | (() => Response),
  payload: Record<string, unknown> = { recipientAgentIds: [NAMED] }
) {
  const { h, publish } = await registeredRuntime();
  h.state.respond = (request) => {
    if (!isMessagePost(request)) {
      return;
    }
    return typeof answer === "function" ? answer() : envelope(answer);
  };
  const result = await publish(payload);
  return { h, commandResult: result.commandResult };
}

describe("ISS-14107 publish command delivery outcome", () => {
  it("AC-3 AC-21 passes the message id, count and per-recipient outcomes through, with named recipients reached counted apart", async () => {
    const recipients = [
      { agentId: NAMED, outcome: SessionMeshRecipientOutcome.Queued, ...LIVE },
    ];
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 3,
      idempotent: false,
      recipients,
    });

    expect(commandResult).toEqual({
      queued: false,
      accepted: true,
      idempotencyKey: "direct-key",
      messageId: MESSAGE_ID,
      deliveries: 3,
      idempotent: false,
      recipients,
      namedReached: 1,
      delivered: true,
    });
  });

  it("AC-4 reports a direct publish that reached no named recipient as not delivered, with each reason", async () => {
    const recipients = [
      { agentId: NAMED, outcome: SessionMeshRecipientOutcome.UnknownAgent },
      {
        agentId: "claude:muted",
        outcome: SessionMeshRecipientOutcome.UnknownAgent,
        ...LIVE,
      },
    ];
    const { commandResult } = await publishAnsweredWith(
      {
        message: { id: MESSAGE_ID },
        deliveries: 0,
        idempotent: false,
        recipients,
      },
      { recipientAgentIds: [NAMED, "claude:muted"] }
    );

    expect(commandResult).toMatchObject({
      accepted: true,
      deliveries: 0,
      namedReached: 0,
      delivered: false,
      recipients,
    });
  });

  it("AC-4 AC-21 reports not delivered when only relevance peers received a message its named recipient did not", async () => {
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 2,
      idempotent: false,
      recipients: [
        {
          agentId: NAMED,
          outcome: SessionMeshRecipientOutcome.UnknownAgent,
          ...LIVE,
        },
      ],
    });

    expect(commandResult).toMatchObject({
      deliveries: 2,
      namedReached: 0,
      delivered: false,
    });
  });

  it("reports a partial delivery as not delivered, with the count reached and each recipient's outcome", async () => {
    const { commandResult } = await publishAnsweredWith(
      {
        message: { id: MESSAGE_ID },
        deliveries: 1,
        idempotent: false,
        recipients: [
          {
            agentId: "claude:gone",
            outcome: SessionMeshRecipientOutcome.UnknownAgent,
          },
          {
            agentId: NAMED,
            outcome: SessionMeshRecipientOutcome.Held,
            ...LIVE,
          },
        ],
      },
      { recipientAgentIds: ["claude:gone", NAMED] }
    );

    expect(commandResult).toMatchObject({ namedReached: 1, delivered: false });
  });

  it("AC-13 passes the liveness of a recipient that is not live through with its queued outcome", async () => {
    const recipients = [
      {
        agentId: NAMED,
        outcome: SessionMeshRecipientOutcome.Queued,
        presence: SessionMeshRecipientPresence.Expired,
        expiresAt: "2026-08-25T00:00:00.000Z",
      },
    ];
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 1,
      idempotent: false,
      recipients,
    });

    expect(commandResult).toMatchObject({ delivered: true, recipients });
  });

  it("AC-15 reports no verdict against an API that predates the delivery outcome", async () => {
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 0,
      idempotent: false,
    });

    expect(commandResult).toEqual({
      queued: false,
      accepted: true,
      idempotencyKey: "direct-key",
      messageId: MESSAGE_ID,
      deliveries: 0,
      idempotent: false,
    });
  });

  it("gives no verdict for an outcome a newer server added", async () => {
    const recipients = [{ agentId: NAMED, outcome: "outcome_from_later" }];
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 0,
      idempotent: false,
      recipients,
    });

    expect(commandResult).toMatchObject({ accepted: true, recipients });
    expect(commandResult).not.toHaveProperty("delivered");
    expect(commandResult).not.toHaveProperty("namedReached");
  });

  it("gives a publish with no named recipient a count and no delivered verdict", async () => {
    const { commandResult } = await publishAnsweredWith(
      {
        message: { id: MESSAGE_ID },
        deliveries: 3,
        idempotent: false,
        recipients: [],
      },
      {}
    );

    expect(commandResult).toMatchObject({ deliveries: 3, recipients: [] });
    expect(commandResult).not.toHaveProperty("delivered");
  });

  it("AC-12 computes delivered on a replay from the stored outcomes, as on a first publish", async () => {
    const { commandResult } = await publishAnsweredWith({
      message: { id: MESSAGE_ID },
      deliveries: 1,
      idempotent: true,
      recipients: [
        {
          agentId: NAMED,
          outcome: SessionMeshRecipientOutcome.Queued,
          ...LIVE,
        },
      ],
    });

    expect(commandResult).toMatchObject({
      accepted: true,
      idempotent: true,
      namedReached: 1,
      delivered: true,
    });
  });
});

describe("ISS-14107 explicit publish goes straight to the cloud", () => {
  it("marks an explicit publish as issued by a command and as a strict replay, gives it no lifetime of its own, and sends it once", async () => {
    const { h, publish } = await registeredRuntime();

    await publish({ recipientAgentIds: [NAMED] });

    const sent = h.requests
      .filter(isMessagePost)
      .filter((request) => request.body?.idempotencyKey === "direct-key");
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).not.toHaveProperty("expiresInSeconds");
    expect(sent[0]?.body).toMatchObject({
      origin: SessionMeshPublishOrigin.Command,
      strictReplay: true,
      recipientAgentIds: [NAMED],
      authorAgentId: "claude:session-1",
    });
    expect(h.ledger().operations).toEqual([]);
  });

  it("AC-17 answers a publish while a tick is still waiting on the cloud", async () => {
    const { h, runtime, publish } = await registeredRuntime();
    const hold = deferred<void>();
    h.state.respond = async (request) => {
      if (isPresencePost(request)) {
        await hold.promise;
      }
      return;
    };
    runtime.start();

    const result = await publish({});

    expect(result.commandResult).toMatchObject({ accepted: true });
    hold.resolve();
    await runtime.whenIdle();
    runtime.stop();
  });

  it("AC-17 reports a publish with no answer as result unknown, not as not sent", async () => {
    const { h, commandResult } = await publishAnsweredWith(() => {
      throw new Error("socket hang up");
    });

    expect(commandResult).toEqual({
      queued: false,
      accepted: false,
      idempotencyKey: "direct-key",
      resultUnknown: true,
    });
    expect(h.ledger().operations).toEqual([]);
  });

  it("AC-17 reports a server error as result unknown", async () => {
    const { commandResult } = await publishAnsweredWith(
      () => new Response("unavailable", { status: 503 })
    );

    expect(commandResult).toMatchObject({
      accepted: false,
      resultUnknown: true,
    });
  });

  it("AC-10 AC-14 reports a reused key as refused with its code, and not as unknown", async () => {
    const { h, commandResult } = await publishAnsweredWith(() =>
      Response.json(
        { success: false, code: SESSION_MESH_PUBLISH_KEY_REUSED_CODE },
        { status: 409 }
      )
    );

    expect(commandResult).toEqual({
      queued: false,
      accepted: false,
      idempotencyKey: "direct-key",
      refusal: { status: 409, code: SESSION_MESH_PUBLISH_KEY_REUSED_CODE },
    });
    expect(h.logs).toContain(
      `${ABANDONED} Error: Session Mesh cloud returned 409`
    );
    expect(h.logs).toContain(
      `Session Mesh abandoned operation detail: endpoint=POST /session-mesh/messages agent=claude:session-1 operation=direct-key code=${SESSION_MESH_PUBLISH_KEY_REUSED_CODE}`
    );
  });

  it("reports a rate-limited publish as refused with its status", async () => {
    const { commandResult } = await publishAnsweredWith(
      () => new Response("slow down", { status: 429 })
    );

    expect(commandResult).toMatchObject({
      accepted: false,
      refusal: { status: 429 },
    });
    expect(commandResult).not.toHaveProperty("resultUnknown");
  });

  it("reports a publish with no access token as not sent, with nothing requested", async () => {
    const h = createMeshHarness();
    let token: string | null = "access-token";
    const runtime = h.runtime({ getAccessToken: () => Promise.resolve(token) });
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    token = null;
    const before = h.requests.length;

    const result = await runtime.handle(
      sessionEvent("MeshCommand", "session-1", {
        operation: "publish",
        agentId: "claude:session-1",
        payload: {
          kind: "discovery",
          summary: "x",
          idempotencyKey: "no-token",
        },
      })
    );

    expect(result.commandResult).toEqual({
      queued: false,
      accepted: false,
      idempotencyKey: "no-token",
    });
    expect(h.requests).toHaveLength(before);
  });
});

describe("ISS-14107 automatic publications keep their origin unset", () => {
  it("sends a hook-driven publication with no origin and no strict replay, so the cloud treats it as automatic", async () => {
    const h = createMeshHarness();
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    const automatic = h.requests.filter(isMessagePost);
    expect(automatic.map((request) => request.body?.kind)).toEqual([
      "work_started",
    ]);
    expect(automatic[0]?.body).not.toHaveProperty("origin");
    expect(automatic[0]?.body).not.toHaveProperty("strictReplay");
  });
});

describe("ISS-14107 strict publish command fields", () => {
  it.each([
    ["recipients", { recipients: [NAMED] }],
    ["recipientAgentId", { recipientAgentId: NAMED }],
    ["recipentAgentIds", { recipentAgentIds: [NAMED] }],
  ])(
    "AC-16 refuses a publish whose payload carries %s and publishes nothing",
    async (field, payload) => {
      const { h, publish } = await registeredRuntime();
      const before = h.count(isMessagePost);

      await expect(publish(payload)).rejects.toThrow(
        `Unknown Mesh command field: ${field}`
      );
      expect(h.count(isMessagePost)).toBe(before);
    }
  );

  it("AC-16 refuses recipientAgentIds placed beside the payload instead of inside it", async () => {
    const { h, publish } = await registeredRuntime();
    const before = h.count(isMessagePost);

    await expect(publish({}, { recipientAgentIds: [NAMED] })).rejects.toThrow(
      "Unknown Mesh command field: recipientAgentIds"
    );
    expect(h.count(isMessagePost)).toBe(before);
  });

  it("still accepts every field the publish operation documents", async () => {
    const { publish } = await registeredRuntime();

    const result = await publish({
      recipientAgentIds: [NAMED],
      context: { note: "evidence" },
      sensitivity: "restricted",
      expiresInSeconds: 600,
    });

    expect(result.commandResult).toMatchObject({ accepted: true });
  });

  it("leaves an unknown field on another operation alone", async () => {
    const { runtime } = await registeredRuntime();

    const result = await runtime.handle(
      sessionEvent("MeshCommand", "session-1", {
        operation: "list",
        agentId: "claude:session-1",
        payload: {},
        somethingElse: true,
      })
    );

    expect(result.commandResult).toHaveProperty("agents");
  });
});

describe("ISS-14107 abandoned operation log detail", () => {
  it("AC-7 names the endpoint, agent ID, operation ID and reason code of a refused publish", () => {
    expect(
      sessionMeshAbandonedOperationDetail(
        {
          id: "docker-budget-1",
          path: "/session-mesh/messages",
          method: "POST",
          body: { authorAgentId: "claude:sender", agentId: "ignored" },
        },
        new SessionMeshCloudError(
          403,
          SessionMeshForbiddenCode.PublishForbidden
        )
      )
    ).toBe(
      "Session Mesh abandoned operation detail: endpoint=POST /session-mesh/messages agent=claude:sender operation=docker-budget-1 code=session_mesh_publish_forbidden"
    );
  });

  it("AC-7 says none for an operation whose body names no agent and a failure with no code", () => {
    expect(
      sessionMeshAbandonedOperationDetail(
        {
          id: "feedback-1",
          path: "/session-mesh/feedback",
          method: "POST",
          body: { kind: "useful" },
        },
        new Error("timeout")
      )
    ).toBe(
      "Session Mesh abandoned operation detail: endpoint=POST /session-mesh/feedback agent=none operation=feedback-1 code=none"
    );
  });

  it("AC-7 logs the detail on its own line and leaves the abandon line as it was", async () => {
    const h = createMeshHarness();
    h.state.respond = (request) =>
      isPresencePost(request)
        ? new Response("offline", { status: 503 })
        : undefined;
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    expect(h.logs).toContain(
      `${ABANDONED} Error: Session Mesh cloud returned 503`
    );
    expect(h.logs).toContain(
      "Session Mesh abandoned operation detail: endpoint=POST /session-mesh/presence agent=claude:session-1 operation=presence:claude:session-1 code=none"
    );
  });
});
