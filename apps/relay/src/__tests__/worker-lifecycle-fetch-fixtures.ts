import { vi } from "vitest";
import type {
  createGatewayHarness,
  MockRelaySocket,
} from "./gateway-harness.js";

type GatewayHarness = ReturnType<typeof createGatewayHarness>;

export function createWorkerLifecycleFetchFixtures(
  apiUrl: string,
  harness: GatewayHarness
) {
  const socketEventUrl = `${apiUrl}/internal/relay/socket-event`;

  function makeOkResponse(body: unknown): Response {
    return {
      ok: true,
      status: 200,
      url: socketEventUrl,
      headers: { get: () => "application/json" },
      text: () => Promise.resolve(JSON.stringify(body)),
    } as unknown as Response;
  }

  function makeErrorResponse(
    status: number,
    body = "upstream failure"
  ): Response {
    return {
      ok: false,
      status,
      url: socketEventUrl,
      headers: { get: () => "text/plain" },
      text: () => Promise.resolve(body),
    } as unknown as Response;
  }

  function stubSmartFetch(extraResponses: Record<string, unknown> = {}) {
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const body = JSON.parse(String((init as RequestInit).body)) as {
          event: string;
          payload?: { targetId?: string };
          targetId?: string;
        };
        const targetId =
          body.payload?.targetId ?? body.targetId ?? "unknown-target";
        const base = { emit: [], targetId, gatewaySessionId: `gw-${targetId}` };
        const override = extraResponses[body.event];
        return Promise.resolve(
          makeOkResponse(
            override === undefined ? base : { ...base, ...override }
          )
        );
      })
    );
  }

  async function registerSocket(
    socket: MockRelaySocket,
    targetId: string
  ): Promise<void> {
    stubSmartFetch();
    await harness.registerSocketTarget(socket, targetId);
  }

  return {
    makeOkResponse,
    makeErrorResponse,
    stubSmartFetch,
    registerSocket,
  };
}
