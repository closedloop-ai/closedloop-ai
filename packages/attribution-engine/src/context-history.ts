import { cacheWrites, numberOf, type PriorContext } from "./ledger-math.ts";
import type { UsageSpan } from "./ledger-usage.ts";
import {
  type CompactRecord,
  Harness,
  RecordKind,
  type TranscriptRecord,
  type UsageRecord,
  UsageSource,
} from "./model.ts";

type RequestLog = {
  baseId?: string;
  id: string;
  keep?: number;
  shape?: string;
  tail: readonly string[];
};

export type Compactions = {
  before: Set<string>;
  requests: Set<string>;
  retained: Map<string, readonly string[]>;
  unmeasured: number;
};

export class ContextHistory {
  private readonly logs = new Map<string, RequestLog>();
  private readonly parents = new Map<string, string>();
  private readonly boundaries: CompactRecord[] = [];

  observe(record: TranscriptRecord): void {
    switch (record.kind) {
      case RecordKind.Compact:
        this.boundaries.push(record);
        break;
      case RecordKind.Usage:
      case RecordKind.Result:
      case RecordKind.Context: {
        const id =
          record.kind === RecordKind.Context ? record.id : record.recordId;
        if (id && record.parentRecordId) {
          this.parents.set(id, record.parentRecordId);
        }
        break;
      }
      case RecordKind.Boundary:
        if (record.id && record.retainedIds) {
          this.logs.set(record.id, {
            baseId: record.baseId,
            id: record.id,
            keep: record.keep,
            shape: record.shape,
            tail: record.retainedIds,
          });
        }
        break;
      default:
        break;
    }
  }

  compactions(harness: Harness, spans: readonly UsageSpan[]): Compactions {
    const before = new Set<string>();
    const retained = new Map<string, readonly string[]>();
    const requests = new Set<string>();
    const native = new Set(
      spans
        .filter(({ first }) => first.source === UsageSource.Response)
        .map(({ first }) => first.id)
    );
    const exact = this.byAncestor(spans);
    let unmeasured = 0;
    for (const boundary of this.boundaries) {
      const first = exact.get(boundary) ?? firstAfter(spans, boundary.line);
      if (first) {
        before.add(first);
        if (boundary.retainedKnown || boundary.retainedIds.length) {
          retained.set(first, boundary.retainedIds);
        }
      }
      if (
        harness === Harness.Codex &&
        boundary.responseId &&
        native.has(boundary.responseId)
      ) {
        requests.add(boundary.responseId);
      } else {
        unmeasured += 1;
      }
    }
    return { before, requests, retained, unmeasured };
  }

  retained(
    previousId: string | undefined,
    current: UsageRecord,
    prior: PriorContext | undefined,
    compacted: boolean
  ): number | undefined {
    if (!(previousId && current.requestLogId && prior?.cached)) {
      return;
    }
    const cached =
      (current.units.cache_read ?? 0) + numberOf(current.units, cacheWrites);
    if (!compacted && cached >= prior.cached) {
      return;
    }
    const old = this.logs.get(previousId);
    const next = this.logs.get(current.requestLogId);
    if (!(old && next)) {
      return;
    }
    const oldKeys = this.expand(old);
    const nextKeys = this.expand(next);
    if (!(oldKeys?.length && nextKeys?.length)) {
      return;
    }
    const setup =
      old.shape && next.shape && old.shape !== next.shape
        ? 0
        : Math.min(prior.setup ?? 0, cached);
    const shared = intersection(oldKeys, nextKeys);
    const estimatedPrior =
      (Math.max(0, prior.cached - setup) * shared) / oldKeys.length;
    const estimatedCurrent =
      (Math.max(0, cached - setup) * shared) / nextKeys.length;
    return setup + Math.floor(Math.min(estimatedPrior, estimatedCurrent));
  }

  reusesSetup(
    initial: string | undefined,
    current: string | undefined
  ): boolean {
    if (!(initial && current)) {
      return false;
    }
    const first = this.logs.get(initial);
    const next = this.logs.get(current);
    if (!first?.shape || first.shape !== next?.shape) {
      return false;
    }
    const prefix = this.expand(first);
    const currentIds = this.expand(next);
    return Boolean(
      prefix?.length &&
        currentIds &&
        prefix.every((id, index) => currentIds[index] === id)
    );
  }

  rebuildContext(
    previousId?: string,
    currentId?: string,
    compactedIds?: readonly string[]
  ) {
    const previous = previousId ? this.logs.get(previousId) : undefined;
    const current = currentId ? this.logs.get(currentId) : undefined;
    const previousKeys = previous && this.expand(previous);
    const currentKeys = current && this.expand(current);
    const retainedIds =
      previousKeys && currentKeys
        ? commonIds(previousKeys, currentKeys)
        : compactedIds;
    return {
      retainedIds,
      shapeChanged: Boolean(
        previous?.shape && current?.shape && previous.shape !== current.shape
      ),
    };
  }

  private byAncestor(spans: readonly UsageSpan[]): Map<CompactRecord, string> {
    const exact = new Map<CompactRecord, string>();
    const ids = new Map(
      this.boundaries
        .filter(({ recordId }) => recordId)
        .map((entry) => [entry.recordId, entry])
    );
    if (!ids.size) {
      return exact;
    }
    const memo = new Map<string, CompactRecord | undefined>();
    for (const { first } of spans) {
      if (first.source === UsageSource.Advisor) {
        continue;
      }
      const boundary = this.nearest(first.parentRecordId, ids, memo);
      if (boundary && !exact.has(boundary)) {
        exact.set(boundary, first.id);
      }
    }
    return exact;
  }

  private nearest(
    from: string | undefined,
    ids: ReadonlyMap<string | undefined, CompactRecord>,
    memo: Map<string, CompactRecord | undefined>
  ): CompactRecord | undefined {
    const seen = new Set<string>();
    let key = from;
    let resolved: CompactRecord | undefined;
    while (key && !seen.has(key)) {
      resolved = ids.get(key) ?? memo.get(key);
      if (resolved || memo.has(key)) {
        break;
      }
      seen.add(key);
      key = this.parents.get(key);
    }
    for (const id of seen) {
      memo.set(id, resolved);
    }
    return resolved;
  }

  private expand(log: RequestLog): string[] | undefined {
    let step: RequestLog | undefined = log;
    let count = Number.POSITIVE_INFINITY;
    const reversed: string[][] = [];
    const seen = new Set<string>();
    while (step) {
      if (seen.has(step.id)) {
        return;
      }
      seen.add(step.id);
      const kept = step.keep ?? 0;
      reversed.push(step.tail.slice(0, Math.max(0, count - kept)));
      count = Math.min(kept, count);
      if (!count) {
        return reversed.reverse().flat();
      }
      step = step.baseId ? this.logs.get(step.baseId) : undefined;
    }
  }
}

function commonIds(
  previous: readonly string[],
  current: readonly string[]
): string[] {
  const available = new Set(current);
  return [...new Set(previous.filter((id) => available.has(id)))];
}

function firstAfter(
  spans: readonly UsageSpan[],
  line: number
): string | undefined {
  let left = 0;
  let right = spans.length;
  while (left < right) {
    const middle = left + Math.floor((right - left) / 2);
    if ((spans[middle]?.first.line ?? Number.POSITIVE_INFINITY) <= line) {
      left = middle + 1;
    } else {
      right = middle;
    }
  }
  for (let index = left; index < spans.length; index += 1) {
    const first = spans[index]?.first;
    if (first && first.source !== UsageSource.Advisor) {
      return first.id;
    }
  }
}

function intersection(old: readonly string[], next: readonly string[]): number {
  const ids = new Set(old);
  let shared = 0;
  for (const key of next) {
    shared += Number(ids.delete(key));
  }
  return shared;
}
