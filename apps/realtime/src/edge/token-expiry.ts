import { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import {
  type ErrorPayload,
  RealtimeEvent,
} from "@repo/realtime-contract/protocol";
import type { RealtimeTokenClaims } from "@repo/realtime-contract/token";
import type { RealtimeSocket } from "./socket-server";

export type ConnectionState = {
  expiryTimer: ReturnType<typeof setTimeout> | undefined;
};

export type Clock = () => number;

export function tokenExpiresAtMs(claims: RealtimeTokenClaims): number {
  return claims.exp * 1000;
}

export function armTokenExpiry(
  state: ConnectionState,
  socket: RealtimeSocket,
  now: Clock
): void {
  clearTokenExpiry(state);
  if (!socket.connected) {
    return;
  }
  const expiresAtMs = tokenExpiresAtMs(socket.data.claims);
  const delayMs = Math.min(
    Math.max(0, expiresAtMs - now()),
    MAX_TIMER_DELAY_MS
  );
  state.expiryTimer = setTimeout(() => {
    state.expiryTimer = undefined;
    if (now() < expiresAtMs) {
      armTokenExpiry(state, socket, now);
      return;
    }
    const payload: ErrorPayload = { code: RealtimeErrorCode.TokenExpired };
    socket.emit(RealtimeEvent.Error, payload);
    socket.disconnect(true);
  }, delayMs);
}

export function clearTokenExpiry(state: ConnectionState): void {
  if (state.expiryTimer !== undefined) {
    clearTimeout(state.expiryTimer);
    state.expiryTimer = undefined;
  }
}

const MAX_TIMER_DELAY_MS = 2_147_483_647;
