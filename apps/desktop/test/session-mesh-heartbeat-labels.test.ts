import { sessionMeshPresenceValidator } from "@repo/api/src/types/session-mesh";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { runSessionMeshHeartbeat } from "../src/main/session-mesh/session-mesh-heartbeat.js";
import type { SessionMeshLiveSession } from "../src/main/session-mesh/session-mesh-session-registry.js";

const sentBatch = z.object({
  presences: z.array(
    z.looseObject({ agentId: z.string(), label: z.string().optional() })
  ),
});

function drain(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

describe("heartbeat and session names (ISS-14377 review)", () => {
  it("sends presence without waiting for the label refresh, and the next beat carries the name that refresh found", async () => {
    const session: SessionMeshLiveSession = {
      presence: sessionMeshPresenceValidator.parse({
        agentId: "claude:s1",
        harness: "claude",
        workspace: { repository: "example.test/org/repo", revision: "sha" },
        lineage: { sessionId: "s1" },
      }),
      sourceKey: "source",
      touched: 0,
      cwd: "/repo",
    };
    const sessions = new Map([["claude:s1", session]]);
    let finishRefresh: (() => void) | undefined;
    const labels = {
      startRefresh: vi.fn((open: Map<string, SessionMeshLiveSession>) => {
        finishRefresh = () => {
          for (const live of open.values()) {
            live.presence = { ...live.presence, label: "named" };
          }
        };
      }),
      refresh: vi.fn(() => new Promise<void>(() => undefined)),
    };
    const request = vi.fn((_endpoint: string, body: unknown) =>
      Promise.resolve({
        results: sentBatch.parse(body).presences.map((presence) => ({
          agentId: presence.agentId,
          ok: true,
        })),
      })
    );
    const deps = {
      sessions,
      sourceKey: "source",
      now: () => 0,
      log: () => undefined,
      isCurrent: () => true,
      request,
      poll: () => Promise.resolve({}),
      deliver: () => undefined,
      labels,
      batch: { unsupported: false },
    };

    const beat = runSessionMeshHeartbeat(deps);
    await drain();
    expect(request).toHaveBeenCalledTimes(1);
    await beat;
    const first = sentBatch.parse(request.mock.calls[0]?.[1]).presences[0];
    expect(first?.agentId).toBe("claude:s1");
    expect(Object.hasOwn(first ?? {}, "label")).toBe(false);

    finishRefresh?.();
    await runSessionMeshHeartbeat(deps);
    expect(
      sentBatch.parse(request.mock.calls[1]?.[1]).presences[0]?.label
    ).toBe("named");
  });
});
