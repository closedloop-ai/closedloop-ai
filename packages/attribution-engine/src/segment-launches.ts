import type { ThreadRecord } from "./model.ts";
import type { CaptureIdentity } from "./result-row.ts";
import { SegmentKind as Kind, type SegmentEvent } from "./segment-events.ts";

export class SegmentLaunches {
  private readonly payers = new Map<number, string>();
  private readonly launches = new Map<string, Map<number, Set<string>>>();

  observe(
    capture: number,
    events: readonly SegmentEvent[],
    payer: string
  ): void {
    this.payers.set(capture, payer);
    for (const event of events) {
      const target = event.targets[0];
      const child = event.detail;
      if (
        event.kind !== Kind.Launch ||
        !child ||
        !target ||
        event.targets.length !== 1
      ) {
        continue;
      }
      const sources =
        this.launches.get(child) ?? new Map<number, Set<string>>();
      const targets = sources.get(capture) ?? new Set<string>();
      targets.add(target);
      sources.set(capture, targets);
      this.launches.set(child, sources);
    }
  }

  seed(
    capture: number,
    identity: CaptureIdentity,
    threads: readonly ThreadRecord[],
    payer: string,
    nativeParents: ReadonlySet<number>
  ): SegmentEvent | undefined {
    const stem = identity.basename
      .replace(extension, "")
      .replace(agentPrefix, "");
    const ids = new Set([
      stem,
      identity.thread.replace(agentPrefix, ""),
      threads[0]?.sessionId,
    ]);
    const candidates = new Map<number, Set<string>>();
    for (const id of ids) {
      if (!id) {
        continue;
      }
      for (const [source, targets] of this.launches.get(id) ?? []) {
        if (
          source !== capture &&
          (this.payers.get(source) === payer || nativeParents.has(source))
        ) {
          const existing = candidates.get(source) ?? new Set<string>();
          for (const target of targets) {
            existing.add(target);
          }
          candidates.set(source, existing);
        }
      }
    }
    const targets = candidates.values().next().value;
    const target = targets?.values().next().value;
    if (candidates.size === 1 && targets?.size === 1 && target) {
      return { kind: Kind.LaunchSeed, line: 0, targets: [target] };
    }
  }
}

const extension = /\.jsonl(?:\.zst)?$/;
const agentPrefix = /^agent-/;
