import { ClaudeCodeTelemetryDropReason } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { DesktopPrisma } from "../database/prisma-client.js";

export const ClaudeCodeSignalDropReason = ClaudeCodeTelemetryDropReason;
export type ClaudeCodeSignalDropReason = ClaudeCodeTelemetryDropReason;

export function isRecordableDropCount(count: number): boolean {
  return Number.isSafeInteger(count) && count > 0;
}

export type ClaudeCodeSignalDropRecorder = {
  record(input: {
    harness: string;
    reason: ClaudeCodeSignalDropReason;
    count: number;
  }): Promise<void>;
};

export type ClaudeCodeSignalDropRecorderOptions = {
  prisma: Pick<DesktopPrisma, "write">;
  now?: () => string;
  warn?: (message: string) => void;
};

export function claudeCodeSignalDropId(
  harness: string,
  reason: ClaudeCodeSignalDropReason
): string {
  return `${harness}:${reason}`;
}

export function createClaudeCodeSignalDropRecorder(
  options: ClaudeCodeSignalDropRecorderOptions
): ClaudeCodeSignalDropRecorder {
  const now = options.now ?? (() => new Date().toISOString());
  return {
    async record({ harness, reason, count }) {
      if (!isRecordableDropCount(count)) {
        options.warn?.(
          `claude-code signal drop refused: ${reason} reported an unrecordable count (${count})`
        );
        return;
      }
      const observedAt = now();
      const id = claudeCodeSignalDropId(harness, reason);
      await options.prisma.write((client) =>
        client.claudeCodeSignalDrop.upsert({
          where: { id },
          create: {
            id,
            harness,
            reason,
            droppedCount: BigInt(count),
            firstObservedAt: observedAt,
            lastObservedAt: observedAt,
          },
          update: {
            droppedCount: { increment: BigInt(count) },
            lastObservedAt: observedAt,
          },
        })
      );
    },
  };
}
