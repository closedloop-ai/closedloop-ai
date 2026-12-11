import {
  SESSION_MESH_NO_REPOSITORY,
  SessionMeshPublishOrigin,
  sessionMeshPresenceValidator,
} from "@repo/api/src/types/session-mesh";
import {
  SessionMeshCommandOperation,
  SessionMeshCommandPrincipal,
  sessionMeshPersonAgentId,
} from "@repo/api/src/types/session-mesh-local";
import { describe, expect, it, vi } from "vitest";
import { resolveCommandSession } from "../src/main/session-mesh/session-mesh-command-session.js";
import {
  executeMeshCommand,
  parseMeshCommand,
} from "../src/main/session-mesh/session-mesh-commands.js";
import { SESSION_MESH_PRESENCE_PATH } from "../src/main/session-mesh/session-mesh-heartbeat.js";

const IDENTITY = { userId: "user-1", computeTargetId: "machine-1" };
const NOT_THIS_SESSION =
  "Mesh commands require this harness's locally registered session in the current account";

function queue() {
  return {
    enqueue: vi.fn().mockReturnValue(true),
    drain: vi.fn().mockResolvedValue(new Set<string>()),
  };
}

function resolve(
  data: Record<string, unknown>,
  options: {
    sourceKey?: string | null;
    identity?: typeof IDENTITY | null;
    outbox?: ReturnType<typeof queue>;
  } = {}
) {
  return resolveCommandSession({
    sourceKey:
      options.sourceKey === undefined ? "account-1" : options.sourceKey,
    event: { harness: "claude", hookType: "MeshCommand", data },
    command: parseMeshCommand(data),
    sessions: new Map(),
    register: vi.fn().mockResolvedValue(undefined),
    identity: options.identity === undefined ? IDENTITY : options.identity,
    queue: options.outbox ?? queue(),
  });
}

describe("AC-009 AC-013 the terminal sender", () => {
  it("lists the person under person:<user>:<machine>, harness unknown, outside any repository, before the command runs", async () => {
    const outbox = queue();
    let written: (value: Set<string>) => void = () => undefined;
    outbox.drain.mockReturnValue(
      new Promise<Set<string>>((resolveDrain) => {
        written = resolveDrain;
      })
    );
    let settled = false;
    const pending = resolve(
      {
        operation: SessionMeshCommandOperation.Fetch,
        principal: SessionMeshCommandPrincipal.Person,
      },
      { outbox }
    ).finally(() => {
      settled = true;
    });
    await vi.waitFor(() => expect(outbox.drain).toHaveBeenCalled());
    await Promise.resolve();
    expect(settled).toBe(false);
    written(new Set());
    const session = await pending;
    expect(session.presence).toMatchObject({
      agentId: sessionMeshPersonAgentId(IDENTITY),
      harness: "unknown",
      workspace: {
        repository: SESSION_MESH_NO_REPOSITORY,
        revision: SESSION_MESH_NO_REPOSITORY,
      },
    });
    expect(outbox.enqueue).toHaveBeenCalledWith(
      "account-1",
      SESSION_MESH_PRESENCE_PATH,
      session.presence,
      "presence:person:user-1:machine-1"
    );
    expect(outbox.drain).toHaveBeenCalledWith(
      "account-1",
      "presence:person:user-1:machine-1"
    );
  });

  it("is refused while Desktop is signed out", async () => {
    await expect(
      resolve(
        {
          operation: SessionMeshCommandOperation.Fetch,
          principal: SessionMeshCommandPrincipal.Person,
        },
        { sourceKey: null }
      )
    ).rejects.toThrow("Session Mesh requires Desktop to be signed in");
    await expect(
      resolve(
        {
          operation: SessionMeshCommandOperation.Fetch,
          principal: SessionMeshCommandPrincipal.Person,
        },
        { identity: null }
      )
    ).rejects.toThrow("Session Mesh requires Desktop to be signed in");
  });

  it("keeps today's refusal for a call with no identity that does not ask for the person (AC-010)", async () => {
    const outbox = queue();
    await expect(
      resolve({ operation: SessionMeshCommandOperation.Fetch }, { outbox })
    ).rejects.toThrow(NOT_THIS_SESSION);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it("ignores the principal when the caller names a Mesh ID (AC-010)", async () => {
    const outbox = queue();
    await expect(
      resolve(
        {
          operation: SessionMeshCommandOperation.Fetch,
          principal: SessionMeshCommandPrincipal.Person,
          agentId: "claude:other",
        },
        { outbox }
      )
    ).rejects.toThrow(NOT_THIS_SESSION);
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it("registers the shell's own session, never the person, when the shell names a session (AC-010)", async () => {
    const outbox = queue();
    const register = vi.fn().mockResolvedValue(undefined);
    const data = {
      operation: SessionMeshCommandOperation.Fetch,
      principal: SessionMeshCommandPrincipal.Person,
      sessionId: "session-1",
      cwd: "/work/repo",
    };
    await expect(
      resolveCommandSession({
        sourceKey: "account-1",
        event: { harness: "claude", hookType: "MeshCommand", data },
        command: parseMeshCommand(data),
        sessions: new Map(),
        register,
        identity: IDENTITY,
        queue: outbox,
      })
    ).rejects.toThrow(NOT_THIS_SESSION);
    expect(register).toHaveBeenCalledWith(
      "account-1",
      "session-1",
      "/work/repo"
    );
    expect(outbox.enqueue).not.toHaveBeenCalled();
  });

  it("ignores a principal this build does not know", () => {
    expect(
      parseMeshCommand({
        operation: SessionMeshCommandOperation.Fetch,
        principal: "robot",
      }).principal
    ).toBeUndefined();
  });
});

describe("AC-009 a person's publish carries the person origin", () => {
  const publish = async (agentId: string) => {
    const request = vi.fn().mockResolvedValue({});
    await executeMeshCommand(
      parseMeshCommand({
        operation: SessionMeshCommandOperation.Publish,
        payload: {
          kind: "request",
          summary: "please look",
          idempotencyKey: "key-1",
          recipientAgentIds: ["claude:a"],
        },
      }),
      sessionMeshPresenceValidator.parse({
        agentId,
        workspace: {
          repository: SESSION_MESH_NO_REPOSITORY,
          revision: SESSION_MESH_NO_REPOSITORY,
        },
      }),
      request
    );
    return request.mock.calls[0]?.[1];
  };

  it("marks the terminal sender's publish person and a session's command", async () => {
    expect(await publish(sessionMeshPersonAgentId(IDENTITY))).toMatchObject({
      origin: SessionMeshPublishOrigin.Person,
      authorAgentId: sessionMeshPersonAgentId(IDENTITY),
    });
    expect(await publish("claude:session-1")).toMatchObject({
      origin: SessionMeshPublishOrigin.Command,
    });
  });
});
