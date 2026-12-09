import type { RealtimeErrorCode } from "@repo/realtime-contract/error-codes";
import type { SignalPayload } from "@repo/realtime-contract/protocol";

export const RealtimeStatus = {
  Connecting: "connecting",
  Open: "open",
  Degraded: "degraded",
  Closed: "closed",
} as const;
export type RealtimeStatus =
  (typeof RealtimeStatus)[keyof typeof RealtimeStatus];

export type RealtimeSignal = Pick<SignalPayload, "type" | "data">;

export type RealtimeChannelListener = {
  onSignal: (signal: RealtimeSignal) => void;
  onResync: () => void;
  onError?: (code: RealtimeErrorCode) => void;
  dataLoadedAt?: () => number | undefined;
  poll?: () => Promise<void>;
  onPollError?: (error: unknown) => void;
};

export type RealtimeClientPort = {
  join: (channel: string, listener: RealtimeChannelListener) => () => void;
  status: () => RealtimeStatus;
  onStatus: (callback: (status: RealtimeStatus) => void) => () => void;
};

export function applyResyncRule(
  listener: RealtimeChannelListener,
  liveAt: number
): void {
  const loadedAt = listener.dataLoadedAt?.();
  if (loadedAt === undefined || loadedAt < liveAt) {
    listener.onResync();
  }
}
