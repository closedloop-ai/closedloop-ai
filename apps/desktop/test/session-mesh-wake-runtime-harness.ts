import path from "node:path";
import { afterEach, vi } from "vitest";
import { SESSION_MESH_WAKE_DIRECTORY } from "../src/main/session-mesh/session-mesh-wake.js";
import {
  createMeshHarness,
  type MeshRequest,
  meshEvent,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

afterEach(() => {
  vi.useRealTimers();
});
export const MESSAGE = "0199a1b2-0000-7000-8000-0000000000aa";
export const ARMED = { mesh_wake_armed: true };

export function isBatchPost(request: MeshRequest): boolean {
  return (
    request.method === "POST" && request.path === "/session-mesh/presence/batch"
  );
}

export function batched(request: MeshRequest | undefined) {
  const presences = request?.body?.presences;
  return Array.isArray(presences)
    ? presences.map(
        (presence: { agentId: string; context: { wakeable?: boolean } }) => [
          presence.agentId,
          presence.context.wakeable,
        ]
      )
    : [];
}

export function wakeHarness(
  wakes: () => Record<string, string[]> = () => ({}),
  directory?: string
) {
  vi.useFakeTimers();
  const h = createMeshHarness(directory);
  h.state.respond = (request) =>
    isBatchPost(request)
      ? Response.json({
          success: true,
          data: {
            results: batched(request).map(([agentId]) => ({
              agentId,
              ok: true,
            })),
            wakes: batched(request)
              .filter(
                ([agentId, wakeable]) => wakeable && wakes()[`${agentId}`]
              )
              .map(([agentId]) => ({
                agentId,
                messageIds: wakes()[`${agentId}`],
              })),
          },
        })
      : undefined;
  const runtime = h.runtime();
  const send = async (
    hookType: string,
    extra: Record<string, unknown> = {}
  ) => {
    await runtime.handle(sessionEvent(hookType, "s1", extra));
    await runtime.whenIdle();
  };
  const start = async () => {
    runtime.start();
    await runtime.whenIdle();
  };
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await runtime.whenIdle();
  };
  const hook = (data: Record<string, unknown> = {}) =>
    runtime.handle(meshEvent("AwaitWake", { session_id: "s1", ...data }));
  const lastBatch = () => batched(h.requests.filter(isBatchPost).at(-1));
  const wakeFile = path.join(h.directory, SESSION_MESH_WAKE_DIRECTORY, "s1");
  return { h, runtime, send, start, tick, hook, lastBatch, wakeFile };
}

export async function idleSession(wakes?: () => Record<string, string[]>) {
  const harness = wakeHarness(wakes);
  await harness.send("SessionStart", ARMED);
  await harness.send("Stop");
  await harness.start();
  return harness;
}
