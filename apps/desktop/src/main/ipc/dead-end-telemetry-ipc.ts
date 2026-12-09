import { DEAD_END_TELEMETRY_CHANNEL } from "../../shared/dead-end-telemetry-contract.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

export const DeadEndTelemetryIpcChannel = {
  RecordDeadEnd: DEAD_END_TELEMETRY_CHANNEL,
} as const;

export type DeadEndTelemetryIpcChannel =
  (typeof DeadEndTelemetryIpcChannel)[keyof typeof DeadEndTelemetryIpcChannel];

type IpcMainLike = {
  handle: (
    channel: DeadEndTelemetryIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type DeadEndTelemetryIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  recordDeadEndTelemetry?: (payload: unknown) => boolean;
};

export function registerDeadEndTelemetryIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: DeadEndTelemetryIpcDeps
): void {
  ipcMainLike.handle(
    DeadEndTelemetryIpcChannel.RecordDeadEnd,
    (event, rawPayload) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      return { ok: deps.recordDeadEndTelemetry?.(rawPayload) ?? false };
    }
  );
}
