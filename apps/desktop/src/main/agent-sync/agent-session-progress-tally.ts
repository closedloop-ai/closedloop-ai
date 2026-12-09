import type { SessionWalkCursorRow } from "./agent-session-read-model.js";
import { StartupCatchUpWatermark } from "./agent-session-startup-catch-up.js";
import {
  buildAgentSessionSyncProgress,
  type SessionProgressInput,
} from "./agent-session-sync-progress-counts.js";
import type { AgentSessionSyncProgress } from "./agent-session-sync-service-options.js";

export class SessionProgressTally {
  private delivered = 0;

  private inFlightHighWater = 0;

  private sendingIds: readonly string[] = [];

  private readonly startupCatchUp = new StartupCatchUpWatermark();

  noteSending(ids: readonly string[]): void {
    this.sendingIds = ids;
  }

  noteDelivered(ids: readonly string[]): void {
    this.delivered += ids.length;
    this.startupCatchUp.noteDelivered(ids);
  }

  noteFed(sourceKey: string, owedIds: () => readonly string[]): void {
    this.startupCatchUp.noteFed(sourceKey, owedIds, Date.now());
  }

  noteRowsRead(rows: readonly SessionWalkCursorRow[]): void {
    this.startupCatchUp.noteRowsRead(rows);
  }

  noteDeparted(
    ids: readonly string[],
    deadLettered: ReadonlyMap<string, number>
  ): void {
    this.startupCatchUp.noteDeadLettered(
      ids.filter((id) => deadLettered.has(id))
    );
    this.startupCatchUp.noteLeftTotal(
      ids.filter((id) => !deadLettered.has(id))
    );
  }

  noteOngoing(ids: readonly string[]): void {
    this.startupCatchUp.noteLeftTotal(ids);
  }

  dropStartupCatchUp(): void {
    this.startupCatchUp.reset();
  }

  reset(): void {
    this.delivered = 0;
    this.inFlightHighWater = 0;
    this.sendingIds = [];
    this.startupCatchUp.reset();
  }

  sample(
    input: Omit<
      SessionProgressInput,
      "delivered" | "inFlightHighWater" | "sendingIds" | "startupCatchUp"
    >
  ): AgentSessionSyncProgress {
    const progress = buildAgentSessionSyncProgress({
      ...input,
      sendingIds: this.sendingIds,
      delivered: this.delivered,
      inFlightHighWater: this.inFlightHighWater,
      startupCatchUp: this.startupCatchUp.read(input.hydratedSourceKey),
    });
    this.inFlightHighWater = progress.inFlightTotalSessions ?? 0;
    return progress;
  }
}
