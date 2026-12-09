import { EffectVerdict, writeBody } from "../effects.ts";
import { materialDigest } from "../fingerprints.ts";
import { type Node, Operation } from "../graph-model.ts";
import type { CallRecord } from "../model.ts";

type Saved = { body: string; recordId: string };

export type MaterialWrite = {
  epoch: number;
  node: Node;
  parentRecordId?: string;
  recordId?: string;
};

export class SavedDocumentMaterial {
  private readonly saved = new Map<number, Saved | null>();
  private readonly blockedAt = new Map<number, number>();

  submitted(record: CallRecord): string | undefined {
    return materialDigest(writeBody(record.args));
  }

  result(
    node: Node,
    submitted: string | undefined,
    saved: string | undefined,
    recordId: string | undefined
  ): void {
    if (
      node.effectVerdict === EffectVerdict.Verified &&
      node.committedNames &&
      recordId &&
      saved &&
      submitted === saved &&
      !this.saved.has(node.index)
    ) {
      this.saved.set(node.index, { body: saved, recordId });
    }
  }

  replay(node: Node): void {
    if (node.operation === Operation.Mutate) {
      this.saved.set(node.index, null);
    }
  }

  activity(epoch: number, node: Node): void {
    if (
      node.operation !== Operation.Mutate &&
      node.operation !== Operation.Read &&
      node.operation !== Operation.Lookup
    ) {
      this.blockedAt.set(
        epoch,
        Math.max(this.blockedAt.get(epoch) ?? 0, node.line)
      );
    }
  }

  gap(epoch: number): void {
    this.blockedAt.set(epoch, Number.POSITIVE_INFINITY);
  }

  disrupted(epoch: number, after: number): boolean {
    return (this.blockedAt.get(epoch) ?? 0) > after;
  }

  matchingRecord(node: Node, digest: string): string | undefined {
    const found = this.proof(node);
    return found?.body === digest ? found.recordId : undefined;
  }

  proof(node: Node): Saved | undefined {
    return this.saved.get(node.index) ?? undefined;
  }
}
