import {
  type CallRecord,
  type ContextRecord,
  ContextRole,
  type ResultRecord,
} from "../model.ts";

type Turn = {
  call?: CallRecordAnchor;
  result?: { id: string; line: number };
  terminal?: string;
};

type CallRecordAnchor = { id: string; recordId: string; line: number };

export class CompletedTurnUse {
  private readonly turns = new Map<number, Turn>();
  private readonly pending = new Map<string, CallRecordAnchor | null>();

  open(epoch: number): void {
    this.turns.set(epoch, {});
  }

  seal(epoch: number): void {
    if (!this.turns.get(epoch)?.terminal) {
      this.turns.delete(epoch);
    }
  }

  call(epoch: number, record: CallRecord): void {
    const anchor =
      record.recordId && !this.pending.has(record.id)
        ? { id: record.id, recordId: record.recordId, line: record.line }
        : null;
    const turn = this.turns.get(epoch);
    if (turn) {
      if (turn.call || this.pending.size > 0 || !anchor) {
        this.turns.delete(epoch);
      } else {
        turn.call = anchor;
      }
    }
    this.pending.set(record.id, anchor);
  }

  result(epoch: number, record: ResultRecord): void {
    const pending = this.pending.get(record.id);
    const anchor = pending && answers(pending, record) ? pending : undefined;
    if (anchor) {
      this.pending.delete(record.id);
    }
    const turn = this.turns.get(epoch);
    if (!turn) {
      return;
    }
    if (!anchor || anchor !== turn.call || turn.result || !record.recordId) {
      this.turns.delete(epoch);
      return;
    }
    turn.result = { id: record.recordId, line: record.line };
  }

  context(epoch: number, record: ContextRecord): void {
    const turn = this.turns.get(epoch);
    const result = turn?.result;
    if (!result || record.role !== ContextRole.Assistant) {
      return;
    }
    if (
      turn.terminal ||
      !record.turnComplete ||
      !record.id ||
      record.parentRecordId !== result.id ||
      record.line <= result.line
    ) {
      this.turns.delete(epoch);
      return;
    }
    turn.terminal = record.id;
  }

  matches(
    epoch: number,
    callId: string | undefined,
    resultId: string | undefined
  ): boolean {
    const turn = this.turns.get(epoch);
    return Boolean(
      turn?.call &&
        turn.result &&
        turn.call.id === callId &&
        turn.result.id === resultId
    );
  }

  proves(
    epoch: number,
    callId: string | undefined,
    resultId: string | undefined,
    descendsFrom: (from: string, to: string) => boolean
  ): boolean {
    const turn = this.turns.get(epoch);
    return Boolean(
      turn?.terminal &&
        turn.call &&
        turn.result &&
        this.matches(epoch, callId, resultId) &&
        descendsFrom(turn.terminal, turn.result.id) &&
        descendsFrom(turn.result.id, turn.call.recordId)
    );
  }
}

function answers(anchor: CallRecordAnchor, result: ResultRecord): boolean {
  return (
    anchor.recordId === result.parentRecordId &&
    (!result.sourceRecordId || result.sourceRecordId === anchor.recordId) &&
    result.line > anchor.line
  );
}
