import { shortContentHash } from "./content-hash";

export const SHORT_HASH_PATTERN = /^[0-9a-f]{12}$/;

export function redactGatewaySessionId(
  gatewaySessionId: string | null | undefined
): string | null {
  return shortContentHash(gatewaySessionId);
}

export function redactTraceGatewaySessionId<
  T extends { gatewaySessionId?: string },
>(trace: T): T {
  if (trace.gatewaySessionId === undefined) {
    return trace;
  }
  return {
    ...trace,
    gatewaySessionId:
      redactGatewaySessionId(trace.gatewaySessionId) ?? undefined,
  };
}
