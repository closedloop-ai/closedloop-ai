import { OutboxResumeOutcome } from "./session-outbox-engine-state.js";

const RESUME_OUTCOME_BLOCKS_THE_LANE: Record<
  OutboxResumeOutcome,
  boolean | null
> = {
  [OutboxResumeOutcome.Seeded]: false,
  [OutboxResumeOutcome.Discarded]: null,
  [OutboxResumeOutcome.ReadFailed]: true,
};

export class SessionResumeHealth {
  private blocked = false;

  record(outcome: OutboxResumeOutcome): void {
    const next = RESUME_OUTCOME_BLOCKS_THE_LANE[outcome];
    if (next !== null) {
      this.blocked = next;
    }
  }

  isResumeBlocked(): boolean {
    return this.blocked;
  }

  clear(): void {
    this.blocked = false;
  }
}
