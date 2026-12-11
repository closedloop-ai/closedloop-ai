import { type CacheRebuild, describeRebuild } from "./cache-rebuild.ts";
import { ContextHistory } from "./context-history.ts";
import {
  type CarryReason,
  classifyRequest,
  mergeUnits,
  numberOf,
  type Parts,
  type PriorContext,
  promptKinds,
} from "./ledger-math.ts";
import { selectUsage, type UsageSpan } from "./ledger-usage.ts";
import {
  type ContextOrigin,
  ContextRole,
  DiagnosticReason,
  type Harness,
  type Position,
  RecordKind,
  type ThreadRecord,
  type TranscriptRecord,
  type UnfamiliarUsage,
  type Units,
  type UsageRecord,
  UsageRole,
  UsageSource,
} from "./model.ts";

export const TimeSource = {
  Request: "request",
  Earlier: "earlier_record",
  Later: "later_record",
  Session: "session_start",
  Unknown: "unknown",
} as const;
export type TimeSource = (typeof TimeSource)[keyof typeof TimeSource];

export type LedgerRequest = {
  carryReason: CarryReason;
  compacted: boolean;
  counterEvidenceKey?: string;
  cwd?: string;
  day?: string;
  firstLine: number;
  fullPromptTokens?: number;
  id: string;
  lastLine: number;
  model?: string;
  ordinal?: number;
  ownerId?: string;
  parts: Parts;
  process: number;
  requestLogId?: string;
  rebuild?: CacheRebuild;
  role?: string;
  sampledThrough?: number;
  reasoningOutputTokens?: number;
  initialSetupUsed?: true;
  source: UsageSource;
  tier?: string;
  speed?: string;
  serviceTier?: string;
  time?: string;
  timeSource: TimeSource;
  units: Units;
  unfamiliarUnits?: UnfamiliarUsage[];
  unledgeredCacheRead?: number;
  usageLines: readonly number[];
};

export type Ledger = {
  compactionsUnmeasured: number;
  counterBaselinesUnmeasured: number;
  counterResets: number;
  diagnostics: Partial<Record<DiagnosticReason, number>>;
  contextOrigins?: Partial<Record<ContextOrigin, number>>;
  harness: Harness;
  requests: LedgerRequest[];
  threads: ThreadRecord[];
  totals: Units;
  missingAdvisors?: {
    id: string;
    ownerId?: string;
    model?: string;
    line: number;
  }[];
  unfamiliarObservations?: { id: string; units: UnfamiliarUsage[] }[];
};

type Stamp = { line: number; time: string };

export class LedgerBuilder {
  private readonly observations: UsageRecord[] = [];
  private readonly context = new ContextHistory();
  private readonly stamps: Stamp[] = [];
  private readonly firstMissingAssistant = new Map<string, Position>();
  private readonly threads: ThreadRecord[] = [];
  private readonly diagnostics: Ledger["diagnostics"] = {};
  private readonly contextOrigins: NonNullable<Ledger["contextOrigins"]> = {};
  private readonly harness: Harness;
  private readonly unavailable = new Map<
    string,
    NonNullable<Ledger["missingAdvisors"]>[number]
  >();
  private readonly unfamiliar = new Map<string, UnfamiliarUsage[]>();

  constructor(harness: Harness) {
    this.harness = harness;
  }

  observe(record: TranscriptRecord): void {
    this.context.observe(record);
    if (
      record.kind !== RecordKind.Thread &&
      record.time &&
      this.stamps.at(-1)?.line !== record.line
    ) {
      this.stamps.push({ line: record.line, time: record.time });
    }
    switch (record.kind) {
      case RecordKind.Timestamp:
        if (
          record.assistantRequest &&
          !this.firstMissingAssistant.has(record.assistantRequest)
        ) {
          this.firstMissingAssistant.set(record.assistantRequest, record);
        }
        break;
      case RecordKind.Usage:
        this.observations.push(record);
        break;
      case RecordKind.Thread:
        this.threads.push(record);
        break;
      case RecordKind.Context:
        if (record.role === ContextRole.Human && record.origin) {
          const origin = record.origin;
          this.contextOrigins[origin] = (this.contextOrigins[origin] ?? 0) + 1;
        }
        break;
      case RecordKind.Diagnostic:
        this.observeUsageDiagnostic(record);
        this.diagnostics[record.reason] =
          (this.diagnostics[record.reason] ?? 0) + 1;
        break;
      default:
        break;
    }
  }

  private observeUsageDiagnostic(
    record: Extract<TranscriptRecord, { kind: typeof RecordKind.Diagnostic }>
  ): void {
    const id = record.requestId;
    if (!id) {
      return;
    }
    if (record.reason === DiagnosticReason.MissingAdvisorUsage) {
      this.unavailable.set(id, {
        id,
        ownerId: record.ownerId,
        model: record.model,
        line: record.line,
      });
    }
    if (record.unfamiliarUnits) {
      this.unfamiliar.set(id, record.unfamiliarUnits);
    }
  }

  finish(): Ledger {
    const selected = selectUsage(this.observations, (line) =>
      processAtLine(this.threads, line)
    );
    const requests: LedgerRequest[] = [];
    const totals: Units = {};
    let previous: PriorContext | undefined;
    let previousLog: string | undefined;
    let previousUsage: UsageRecord | undefined;
    let setupLog: string | undefined;
    const compactions = this.context.compactions(
      this.harness,
      selected.requestSpans
    );
    for (const span of selected.requestSpans) {
      const { first, last } = span;
      const end = last.line;
      const compacted = compactions.before.has(first.id);
      const advisor = first.source === UsageSource.Advisor;
      const process = processAtLine(this.threads, first.line);
      const request = requestUsage(span);
      const retained = this.context.retained(
        previousLog,
        request,
        previous,
        compacted
      );
      const classified = classifyRequest(
        this.harness,
        request,
        previous,
        compacted,
        retained
      );
      const rebuild = classified.rebuild
        ? describeRebuild(
            classified.rebuild,
            request,
            previousUsage,
            this.context.rebuildContext(
              previousLog,
              request.requestLogId,
              compactions.retained.get(first.id)
            ),
            compacted
          )
        : undefined;
      if (!advisor) {
        previousUsage = request;
        if (!previous && Object.keys(classified.parts.overhead).length) {
          setupLog = request.requestLogId;
        }
        previous = classified.prior;
        previousLog = request.requestLogId;
      }
      const anchor = firstAssistantPosition(
        first,
        this.firstMissingAssistant.get(first.id)
      );
      const { time, source } = effectiveTime(
        anchor,
        this.stamps,
        this.threads[process]?.time
      );
      requests.push({
        carryReason: classified.reason,
        compacted,
        counterEvidenceKey: request.counterEvidenceKey,
        cwd: first.cwd,
        day: utcDay(time),
        firstLine: first.line,
        fullPromptTokens: fullPrompt(request),
        id: request.id,
        lastLine: end,
        model: request.model,
        ordinal: first.ordinal,
        ownerId: first.ownerId,
        parts: classified.parts,
        process,
        requestLogId: first.requestLogId ?? request.requestLogId,
        rebuild,
        role: compactions.requests.has(first.id)
          ? UsageRole.Compaction
          : first.role,
        sampledThrough: request.sampledThrough,
        reasoningOutputTokens: request.reasoningOutputTokens,
        initialSetupUsed:
          !advisor && this.context.reusesSetup(setupLog, request.requestLogId)
            ? true
            : undefined,
        source: first.source,
        tier: request.tier,
        speed: request.speed,
        serviceTier: request.serviceTier,
        time,
        timeSource: source,
        units: request.units,
        unfamiliarUnits: this.unfamiliar.get(first.id),
        unledgeredCacheRead: classified.unledgeredCacheRead,
        usageLines: span.lines,
      });
      mergeUnits(totals, request.units);
    }
    const measured = new Set(requests.map(({ id }) => id));
    const missingAdvisors = [...this.unavailable.values()].filter(
      ({ id }) => !measured.has(id)
    );
    const unfamiliarObservations = Array.from(
      this.unfamiliar,
      ([id, units]) => ({ id, units })
    );
    return {
      ...(missingAdvisors.length && { missingAdvisors }),
      ...(unfamiliarObservations.length && { unfamiliarObservations }),
      compactionsUnmeasured: compactions.unmeasured,
      counterBaselinesUnmeasured: selected.counterBaselinesUnmeasured,
      counterResets: selected.counterResets,
      diagnostics: { ...this.diagnostics },
      ...(Object.keys(this.contextOrigins).length > 0 && {
        contextOrigins: { ...this.contextOrigins },
      }),
      harness: this.harness,
      requests,
      threads: [...this.threads],
      totals,
    };
  }
}

export async function buildLedger(
  records: AsyncIterable<TranscriptRecord> | Iterable<TranscriptRecord>,
  harness: Harness
): Promise<Ledger> {
  const builder = new LedgerBuilder(harness);
  for await (const record of records) {
    builder.observe(record);
  }
  return builder.finish();
}

function requestUsage(span: UsageSpan): UsageRecord {
  return {
    ...span.last,
    model: span.last.model ?? span.first.model,
    tier: span.last.tier ?? span.first.tier,
    speed: span.last.speed ?? span.first.speed,
    serviceTier: span.last.serviceTier ?? span.first.serviceTier,
  };
}

function firstAssistantPosition(
  measured: Position,
  earlier: Position | undefined
): Position {
  return earlier && earlier.line < measured.line ? earlier : measured;
}

function effectiveTime(
  first: Position,
  stamps: readonly Stamp[],
  sessionStart?: string
): {
  time?: string;
  source: TimeSource;
} {
  if (first.time) {
    return { time: first.time, source: TimeSource.Request };
  }
  const previous = previousStampIndex(stamps, first.line);
  const earlier = stamps[previous];
  if (earlier) {
    return { time: earlier.time, source: TimeSource.Earlier };
  }
  const next = stamps[previous + 1];
  const later = next?.line === first.line ? stamps[previous + 2] : next;
  if (later) {
    return { time: later.time, source: TimeSource.Later };
  }
  if (sessionStart) {
    return { time: sessionStart, source: TimeSource.Session };
  }
  return { source: TimeSource.Unknown };
}

function previousStampIndex(
  stamps: readonly Pick<Stamp, "line">[],
  line: number
): number {
  let left = 0;
  let right = stamps.length;
  while (left < right) {
    const middle = left + Math.floor((right - left) / 2);
    if ((stamps[middle]?.line ?? Number.POSITIVE_INFINITY) < line) {
      left = middle + 1;
    } else {
      right = middle;
    }
  }
  return left - 1;
}

function utcDay(time: string | undefined): string | undefined {
  return time ? new Date(time).toISOString().slice(0, 10) : undefined;
}

function fullPrompt(usage: UsageRecord): number | undefined {
  if (!promptKinds.some((kind) => usage.units[kind] !== undefined)) {
    return;
  }
  const pass = usage.passes?.[0];
  return numberOf(pass ?? usage.units, promptKinds);
}

export function processAtLine(
  threads: readonly ThreadRecord[],
  line: number
): number {
  return threads.length > 1
    ? Math.max(0, previousStampIndex(threads, line + 1))
    : 0;
}
