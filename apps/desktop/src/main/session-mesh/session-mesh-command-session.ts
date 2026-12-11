import type { SessionMeshPresenceInput } from "@repo/api/src/types/session-mesh";
import { SessionMeshCommandPrincipal } from "@repo/api/src/types/session-mesh-local";
import type { MeshCommand } from "./session-mesh-commands.js";
import {
  SessionMeshCommandRejection,
  type SessionMeshHookEvent,
} from "./session-mesh-hook-contract.js";
import type { SessionMeshOperationQueue } from "./session-mesh-operation-queue.js";
import { registerSessionMeshPerson } from "./session-mesh-person.js";

const SIGNED_OUT = "Session Mesh requires Desktop to be signed in";
const NOT_THIS_SESSION =
  "Mesh commands require this harness's locally registered session in the current account";

export type LiveSession = {
  presence: SessionMeshPresenceInput;
  sourceKey: string;
  touched: number;
  cwd: string;
};

export async function resolveCommandSession(input: {
  sourceKey: string | null;
  event: SessionMeshHookEvent;
  command: MeshCommand;
  sessions: ReadonlyMap<string, LiveSession>;
  register: (
    sourceKey: string,
    sessionId: string,
    cwd: string
  ) => Promise<void>;
  identity: { userId: string; computeTargetId: string } | null;
  queue: Pick<SessionMeshOperationQueue, "enqueue" | "drain">;
}): Promise<LiveSession> {
  const { sourceKey, event, command, sessions } = input;
  const { sessionId, cwd } = command;
  const agentId =
    command.agentId ?? (sessionId ? `${event.harness}:${sessionId}` : "");
  const live = () => {
    const session = sessions.get(agentId);
    if (
      !session ||
      session.sourceKey !== sourceKey ||
      session.presence.harness !== event.harness
    ) {
      throw new SessionMeshCommandRejection(NOT_THIS_SESSION);
    }
    return session;
  };
  if (!sourceKey) {
    throw new SessionMeshCommandRejection(SIGNED_OUT);
  }
  if (!agentId) {
    if (command.principal !== SessionMeshCommandPrincipal.Person) {
      return live();
    }
    const person = await registerSessionMeshPerson(
      sourceKey,
      input.identity,
      input.queue
    );
    if (!person) {
      throw new SessionMeshCommandRejection(SIGNED_OUT);
    }
    return person;
  }
  const existing = sessions.has(agentId) ? live() : null;
  if (!(sessionId && cwd)) {
    return live();
  }
  if (agentId !== `${event.harness}:${sessionId}`) {
    const named = live();
    if (named.presence.lineage.sessionId !== sessionId) {
      throw new SessionMeshCommandRejection(NOT_THIS_SESSION);
    }
    return named;
  }
  if (existing) {
    return existing;
  }
  await input.register(sourceKey, sessionId, cwd);
  return live();
}

export async function rejectUnregistrable(
  register: () => Promise<unknown>
): Promise<void> {
  try {
    await register();
  } catch (error) {
    if (error instanceof SessionMeshCommandRejection) {
      throw error;
    }
    throw new SessionMeshCommandRejection(
      "Session Mesh could not register this shell's session; run the command from inside a git repository with an origin remote"
    );
  }
}
