import type { AgentSessionStartupCatchUp } from "../../shared/startup-catch-up-contract.js";

export const MAX_TRACKED_NEW_SESSIONS = 10_000;

export class StartupCatchUpWatermark {
  private sourceKey: string | null = null;
  private unit1TakenAtMs: number | null = null;
  private unitIds: ReadonlySet<string> = new Set();
  private readonly settledInUnit = new Set<string>();
  private deliveredCount = 0;
  private leftTotalCount = 0;
  private readonly newUnsettled = new Set<string>();
  private readonly newSettled = new Set<string>();
  private startupUnit = true;

  noteFed(
    sourceKey: string,
    owedIds: () => readonly string[],
    nowMs: number
  ): void {
    if (this.sourceKey !== sourceKey) {
      this.reset();
      this.sourceKey = sourceKey;
      this.unit1TakenAtMs = nowMs;
      this.takeUnit(owedIds());
      this.startupUnit = true;
      return;
    }
    if (!this.isComplete() || this.newUnsettled.size === 0) {
      return;
    }
    const fresh = owedIds().filter((id) => this.newUnsettled.has(id));
    if (fresh.length > 0) {
      this.takeUnit(fresh);
      this.startupUnit = false;
    }
  }

  noteRowsRead(
    rows: readonly { id: string; created_at?: string | null }[]
  ): void {
    const takenAtMs = this.unit1TakenAtMs;
    if (takenAtMs === null) {
      return;
    }
    for (const row of rows) {
      if (this.newSettled.has(row.id) || this.newUnsettled.has(row.id)) {
        continue;
      }
      const createdAtMs = Date.parse(row.created_at ?? "");
      if (Number.isFinite(createdAtMs) && createdAtMs >= takenAtMs) {
        addCapped(this.newUnsettled, row.id);
      }
    }
  }

  noteDelivered(ids: Iterable<string>): void {
    this.deliveredCount += this.firstOutcomes(ids).length;
  }

  noteDeadLettered(ids: Iterable<string>): void {
    this.firstOutcomes(ids);
  }

  noteLeftTotal(ids: Iterable<string>): void {
    this.leftTotalCount += this.firstOutcomes(ids).length;
  }

  reset(): void {
    this.sourceKey = null;
    this.unit1TakenAtMs = null;
    this.unitIds = new Set();
    this.clearOutcomes();
    this.newUnsettled.clear();
    this.newSettled.clear();
    this.startupUnit = true;
  }

  read(hydratedSourceKey: string | null): AgentSessionStartupCatchUp | null {
    if (this.sourceKey === null || this.sourceKey !== hydratedSourceKey) {
      return null;
    }
    return {
      totalSessions: this.unitIds.size - this.leftTotalCount,
      deliveredSessions: this.deliveredCount,
      complete: this.isComplete(),
    };
  }

  private firstOutcomes(ids: Iterable<string>): string[] {
    if (this.sourceKey === null) {
      return [];
    }
    const first: string[] = [];
    for (const id of ids) {
      const inStartupUnit = this.startupUnit && this.unitIds.has(id);
      if (this.newUnsettled.delete(id) || !inStartupUnit) {
        addCapped(this.newSettled, id);
      }
      if (this.unitIds.has(id) && !this.settledInUnit.has(id)) {
        this.settledInUnit.add(id);
        first.push(id);
      }
    }
    return first;
  }

  private isComplete(): boolean {
    return this.settledInUnit.size >= this.unitIds.size;
  }

  private takeUnit(ids: readonly string[]): void {
    this.unitIds = new Set(ids);
    this.clearOutcomes();
  }

  private clearOutcomes(): void {
    this.settledInUnit.clear();
    this.deliveredCount = 0;
    this.leftTotalCount = 0;
  }
}

function addCapped(set: Set<string>, id: string): void {
  set.add(id);
  if (set.size > MAX_TRACKED_NEW_SESSIONS) {
    const oldest = set.values().next().value;
    if (oldest !== undefined) {
      set.delete(oldest);
    }
  }
}
