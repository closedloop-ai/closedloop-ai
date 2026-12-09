import type { IncomingMessage, ServerResponse } from "node:http";

export const COMPUTE_TARGET_REGISTER_PATH = "/compute-targets/register";

const SERVICE_UNAVAILABLE = 503;

export type FakeComputeTargetRegister = {
  registerCount: () => number;
  route: (request: IncomingMessage, response: ServerResponse) => boolean;
};

export type FakeComputeTargetRegisterOptions = {
  computeTargetId?: string;
  serverCapabilities?: Record<string, unknown>;
  refuseWithStatus?: number;
};

export function createFakeComputeTargetRegister(
  options: FakeComputeTargetRegisterOptions = {}
): FakeComputeTargetRegister {
  let registerCount = 0;
  return {
    registerCount: () => registerCount,
    route: (request, response) => {
      if (!isRegisterRequest(request)) {
        return false;
      }
      registerCount += 1;
      response.setHeader("Content-Type", "application/json");
      if (options.refuseWithStatus !== undefined) {
        response.statusCode = options.refuseWithStatus;
        response.end(JSON.stringify({ success: false, error: "refused" }));
        return true;
      }
      response.end(
        JSON.stringify({
          success: true,
          data: {
            id: options.computeTargetId ?? "e2e-synthetic-compute-target",
            serverCapabilities: options.serverCapabilities ?? {},
          },
        })
      );
      return true;
    },
  };
}

export function routeUnmodeledComputeTargetRegister(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  if (!isRegisterRequest(request)) {
    return false;
  }
  response.statusCode = SERVICE_UNAVAILABLE;
  response.end();
  return true;
}

function isRegisterRequest(request: IncomingMessage): boolean {
  const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
  return request.method === "POST" && pathname === COMPUTE_TARGET_REGISTER_PATH;
}
