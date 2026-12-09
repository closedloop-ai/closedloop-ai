import {
  type HandshakeAuth,
  REALTIME_SOCKET_PATH,
} from "@repo/realtime-contract/protocol";
import type { ManagerOptions, SocketOptions } from "socket.io-client";
import type { Backoff } from "./backoff";

export type RealtimeSocket = {
  readonly connected: boolean;
  connect(): unknown;
  disconnect(): unknown;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  emit(event: string, ...args: unknown[]): unknown;
  readonly io: {
    on(event: "reconnect_attempt", listener: () => void): unknown;
  };
};

export type RealtimeSocketOptions = Partial<ManagerOptions & SocketOptions>;

export type CreateRealtimeSocket = (
  url: string,
  options: RealtimeSocketOptions
) => RealtimeSocket;

export type SocketAuth = (callback: (auth: HandshakeAuth) => void) => void;

export const RECONNECT_BACKOFF: Backoff = {
  minMs: 500,
  maxMs: 30_000,
  randomizationFactor: 0.5,
};

export function realtimeSocketOptions(auth: SocketAuth): RealtimeSocketOptions {
  return {
    transports: ["websocket"],
    path: REALTIME_SOCKET_PATH,
    reconnectionDelay: RECONNECT_BACKOFF.minMs,
    reconnectionDelayMax: RECONNECT_BACKOFF.maxMs,
    randomizationFactor: RECONNECT_BACKOFF.randomizationFactor,
    autoConnect: false,
    forceNew: true,
    auth,
  };
}
