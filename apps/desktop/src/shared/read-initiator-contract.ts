import { ReadInitiator } from "@repo/api/src/types/read-initiator";

export type SharedAgentSessionReadOptions = { readInitiator?: ReadInitiator };

export function withReadInitiator<TRequest extends object>(
  request: TRequest,
  readInitiator: ReadInitiator | undefined
): TRequest {
  return readInitiator === undefined ? request : { ...request, readInitiator };
}

export function requestReadInitiator(
  payload: unknown
): ReadInitiator | undefined {
  if (typeof payload !== "object" || payload === null) {
    return;
  }
  const value = (payload as { readInitiator?: unknown }).readInitiator;
  return Object.values(ReadInitiator).find((initiator) => initiator === value);
}
