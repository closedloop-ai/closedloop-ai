import { ArtifactKind, type Terms } from "./evidence-terms.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { probeResult } from "./tool-evidence.ts";
import {
  type MutationEvidence,
  mutationEvidence,
  writeObservationKey,
} from "./write-result.ts";

type PendingWrite = {
  effect: MutationEvidence;
  failed: boolean;
  line: number;
  owner: string;
  recordId?: string;
  terms: Terms;
  time?: string;
};

export class DetachedWrites {
  private readonly pending = new Map<string, PendingWrite | null>();

  remember(record: ResultRecord): void {
    const owner = record.sourceRecordId ?? record.parentRecordId;
    if (!owner) {
      return;
    }
    const effect = mutationEvidence(record);
    const target = effect.observed.target;
    if (
      target?.kind !== ArtifactKind.Document &&
      target?.kind !== ArtifactKind.Issue
    ) {
      return;
    }
    const result = probeResult(record);
    const previous = this.pending.get(record.id);
    if (previous === undefined) {
      this.pending.set(record.id, {
        effect,
        failed: result.failed,
        line: record.line,
        owner,
        recordId: record.recordId,
        terms: result.evidence,
        time: record.time,
      });
    } else if (
      previous &&
      (previous.owner !== owner ||
        writeObservationKey(previous.effect, previous.failed) !==
          writeObservationKey(effect, result.failed))
    ) {
      this.pending.set(record.id, null);
    }
  }

  take(call: CallRecord): PendingWrite | undefined {
    const result = this.pending.get(call.id);
    this.pending.delete(call.id);
    if (
      result &&
      call.recordId === result.owner &&
      !(
        call.time &&
        result.time &&
        Date.parse(call.time) > Date.parse(result.time)
      )
    ) {
      return result;
    }
  }

  clear(): void {
    this.pending.clear();
  }
}
