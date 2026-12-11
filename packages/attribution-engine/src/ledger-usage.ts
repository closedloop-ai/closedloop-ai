import { tokenKinds } from "./ledger-math.ts";
import { type Units, type UsageRecord, UsageSource } from "./model.ts";

export type UsageSpan = {
  first: UsageRecord;
  last: UsageRecord;
  lines: number[];
};

export type UsageSelection = {
  counterBaselinesUnmeasured: number;
  counterResets: number;
  requestSpans: UsageSpan[];
};

export function selectUsage(
  observations: readonly UsageRecord[],
  processAt: (line: number) => number
): UsageSelection {
  const nativeByProcess = nativeUsage(observations, processAt);
  const requests = new Map<string, UsageSpan>();
  const counters = new CounterSeries();
  for (const usage of observations) {
    if (usage.source === UsageSource.Response) {
      counters.observeNative(usage, requests.has(usage.id));
    }
    if (usage.source !== UsageSource.Counter) {
      add(requests, usage);
      continue;
    }
    const native = nativeByProcess.get(processAt(usage.line));
    const eligible = eligibleCounter(usage, native);
    const delta = counters.observeCounter(usage, eligible);
    const measuredZero =
      usage.measuredCounterId && Object.keys(usage.units).length > 0;
    if (
      delta &&
      (measuredZero || Object.values(delta).some((count) => count > 0))
    ) {
      add(requests, { ...usage, units: delta });
    }
  }
  return {
    counterBaselinesUnmeasured: counters.baselinesUnmeasured,
    counterResets: counters.resets,
    requestSpans: [...requests.values()],
  };
}

function add(requests: Map<string, UsageSpan>, usage: UsageRecord): void {
  const span = requests.get(usage.id);
  if (span) {
    span.last = usage;
    if (span.lines.at(-1) !== usage.line) {
      span.lines.push(usage.line);
    }
  } else {
    requests.set(usage.id, { first: usage, last: usage, lines: [usage.line] });
  }
}

function pointsSince(
  current: Units,
  prior: Units | undefined
): Units | undefined {
  const delta: Units = {};
  for (const kind of tokenKinds) {
    const count = current[kind];
    if (count === undefined) {
      continue;
    }
    const difference = count - (prior?.[kind] ?? 0);
    if (difference < 0) {
      return;
    }
    delta[kind] = difference;
  }
  return delta;
}

function unitKey(units: Units | undefined): string {
  return tokenKinds.map((kind) => units?.[kind] ?? 0).join(":");
}

type NativeUsage = { first: number; ids: Set<string>; echoes: Set<string> };

function eligibleCounter(
  usage: UsageRecord,
  native: NativeUsage | undefined
): boolean {
  if (!native) {
    return true;
  }
  if (usage.measuredCounterId) {
    return !native.ids.has(usage.id);
  }
  if (usage.cumulative && native.echoes.has(unitKey(usage.cumulative))) {
    return false;
  }
  return usage.line < native.first;
}

function nativeUsage(
  observations: readonly UsageRecord[],
  processAt: (line: number) => number
): Map<number, NativeUsage> {
  const result = new Map<number, NativeUsage>();
  for (const usage of observations) {
    if (usage.source !== UsageSource.Response) {
      continue;
    }
    const process = processAt(usage.line);
    const native = result.get(process) ?? {
      first: usage.line,
      ids: new Set<string>(),
      echoes: new Set<string>(),
    };
    native.ids.add(usage.id);
    if (usage.cumulative) {
      native.echoes.add(unitKey(usage.cumulative));
    }
    result.set(process, native);
  }
  return result;
}

class CounterSeries {
  baselinesUnmeasured = 0;
  resets = 0;
  private total: Units | undefined;
  private measured = true;
  private lastNative: string | undefined;

  observeNative(usage: UsageRecord, duplicate: boolean): void {
    if (duplicate && (usage.id !== this.lastNative || this.measured)) {
      return;
    }
    this.lastNative = usage.id;
    this.total = usage.cumulative;
    this.measured = usage.cumulative !== undefined;
  }

  observeCounter(usage: UsageRecord, eligible: boolean): Units | undefined {
    const total = usage.cumulative;
    if (!total) {
      return eligible ? usage.units : undefined;
    }
    const measured = this.measured;
    const previous = this.total;
    const delta = measured ? pointsSince(total, previous) : undefined;
    this.total = total;
    this.measured = true;
    if (delta === undefined && measured) {
      this.resets += 1;
    }
    if (!eligible) {
      return;
    }
    const reported =
      Object.keys(usage.units).length > 0 &&
      pointsSince(total, usage.units) !== undefined;
    if (
      reported &&
      (delta === undefined || unitKey(delta) !== unitKey(usage.units))
    ) {
      if (!(previous && measured)) {
        this.baselinesUnmeasured += 1;
      }
      if (
        usage.measuredCounterId ||
        !previous ||
        unitKey(previous) !== unitKey(total)
      ) {
        return usage.units;
      }
    }
    if (!measured) {
      this.baselinesUnmeasured += 1;
    }
    return delta;
  }
}
