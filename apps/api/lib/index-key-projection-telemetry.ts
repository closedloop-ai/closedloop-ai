import {
  EmissionRollupCause,
  FixedWindowEmissionThrottle,
} from "@/lib/observability/fixed-window-emission-throttle";

export const IndexKeyProjectionReason = {
  Component: "component",
  Invocation: "invocation",
  SessionBatch: "session_batch",
  Transcript: "transcript",
} as const;
export type IndexKeyProjectionReason =
  (typeof IndexKeyProjectionReason)[keyof typeof IndexKeyProjectionReason];

export type IndexKeyProjectionOrgScope = {
  organizationId: string;
};

export type IndexKeyProjectionScope = IndexKeyProjectionOrgScope & {
  computeTargetId: string;
};

export type IndexKeyProjectionRollupEmitter = (
  scope: IndexKeyProjectionOrgScope & { computeTargetId?: string },
  occurrences: number,
  flushedBy: EmissionRollupCause
) => void;

export const INDEX_KEY_PROJECTION_ORG_BUDGET = 10;

const KEY_DELIMITER = "|";

export type IndexKeyProjectionEmissionGateOptions = {
  reason: IndexKeyProjectionReason;
  onRollup: IndexKeyProjectionRollupEmitter;
  orgBudget?: number;
};

export class IndexKeyProjectionEmissionGate {
  private readonly reason: IndexKeyProjectionReason;
  private readonly onRollup: IndexKeyProjectionRollupEmitter;
  private readonly orgBudget: FixedWindowEmissionThrottle<IndexKeyProjectionOrgScope>;
  private readonly targets: FixedWindowEmissionThrottle<IndexKeyProjectionScope>;

  constructor(options: IndexKeyProjectionEmissionGateOptions) {
    this.reason = options.reason;
    this.onRollup = options.onRollup;
    this.orgBudget = new FixedWindowEmissionThrottle({
      maxPerWindow: options.orgBudget ?? INDEX_KEY_PROJECTION_ORG_BUDGET,
      onFlush: (scope, occurrences, cause) =>
        this.onRollup(scope, occurrences, cause),
    });
    this.targets = new FixedWindowEmissionThrottle({
      onFlush: (scope, occurrences, cause) =>
        this.onRollup(scope, occurrences, cause),
    });
  }

  record(scope: IndexKeyProjectionScope, now: number): boolean {
    const decision = this.targets.record(this.targetKey(scope), scope, now);
    if (decision.flushedSuppressedCount > 0) {
      this.onRollup(
        scope,
        decision.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    if (!decision.emit) {
      return false;
    }
    const orgScope: IndexKeyProjectionOrgScope = {
      organizationId: scope.organizationId,
    };
    const budget = this.orgBudget.record(this.orgKey(orgScope), orgScope, now);
    if (budget.flushedSuppressedCount > 0) {
      this.onRollup(
        orgScope,
        budget.flushedSuppressedCount,
        EmissionRollupCause.Window
      );
    }
    return budget.emit;
  }

  clear(): void {
    this.orgBudget.clear();
    this.targets.clear();
  }

  get size(): number {
    return this.orgBudget.size + this.targets.size;
  }

  private orgKey(scope: IndexKeyProjectionOrgScope): string {
    return [this.reason, scope.organizationId].join(KEY_DELIMITER);
  }

  private targetKey(scope: IndexKeyProjectionScope): string {
    return [this.reason, scope.organizationId, scope.computeTargetId].join(
      KEY_DELIMITER
    );
  }
}
