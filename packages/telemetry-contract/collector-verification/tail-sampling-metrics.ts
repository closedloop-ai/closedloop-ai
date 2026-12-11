import type { Scenario, ScenarioManifestEntry } from "./synthetic-otlp";
import {
  SCENARIO_ATTRIBUTE_KEY,
  Scenario as ScenarioValue,
} from "./synthetic-otlp";

export type PolicyDecision = {
  readonly sampledTrue: number;
  readonly sampledFalse: number;
};

export type DecisionMetrics = ReadonlyMap<string, PolicyDecision>;

const METRIC_LINE =
  /^otelcol_processor_tail_sampling_count_traces_sampled(?:_total)?\{([^}]*)\}\s+([0-9.eE+-]+)(?:\s+\d+)?\s*$/;
const LABEL_PAIR = /(\w+)="((?:[^"\\]|\\.)*)"/g;
const LABEL_ESCAPE = /\\(.)/g;

function parseLabels(labelBlock: string): Record<string, string> {
  const labels: Record<string, string> = {};
  for (const match of labelBlock.matchAll(LABEL_PAIR)) {
    const key = match[1];
    const value = match[2];
    if (key !== undefined && value !== undefined) {
      labels[key] = value.replace(LABEL_ESCAPE, "$1");
    }
  }
  return labels;
}

export function parseDecisionMetrics(prometheusText: string): DecisionMetrics {
  const byPolicy = new Map<
    string,
    { sampledTrue: number; sampledFalse: number }
  >();

  for (const rawLine of prometheusText.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }
    const match = METRIC_LINE.exec(line);
    if (!match) {
      continue;
    }
    const labels = parseLabels(match[1] ?? "");
    const policy = labels.policy;
    const sampled = labels.sampled;
    const value = Number(match[2]);
    if (
      policy === undefined ||
      sampled === undefined ||
      !Number.isFinite(value)
    ) {
      continue;
    }
    const entry = byPolicy.get(policy) ?? { sampledTrue: 0, sampledFalse: 0 };
    if (sampled === "true") {
      entry.sampledTrue += Math.round(value);
    } else if (sampled === "false") {
      entry.sampledFalse += Math.round(value);
    }
    byPolicy.set(policy, entry);
  }

  return byPolicy;
}

export function parseExportedScenarioCounts(
  fileContent: string
): ReadonlyMap<Scenario, number> {
  return parseExport(fileContent).counts;
}

function parseExport(fileContent: string): ParsedExport {
  const traceSpansByScenario = new Map<Scenario, Map<string, Set<string>>>();
  let malformedLines = 0;

  const add = (scenario: string, traceId: string, spanName: string): void => {
    const key = scenario as Scenario;
    const traceSpans = traceSpansByScenario.get(key) ?? new Map();
    const spanNames = traceSpans.get(traceId) ?? new Set<string>();
    spanNames.add(spanName);
    traceSpans.set(traceId, spanNames);
    traceSpansByScenario.set(key, traceSpans);
  };

  for (const rawLine of fileContent.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0) {
      continue;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      malformedLines += 1;
      continue;
    }
    for (const span of iterateSpans(parsed)) {
      const scenario = scenarioOf(span);
      const traceId = span.traceId;
      const spanName = span.name;
      if (
        scenario !== undefined &&
        typeof traceId === "string" &&
        typeof spanName === "string"
      ) {
        add(scenario, traceId, spanName);
      }
    }
  }

  const counts = new Map<Scenario, number>();
  for (const [scenario, traceSpans] of traceSpansByScenario) {
    counts.set(scenario, countCompleteRetainedTraces(scenario, traceSpans));
  }
  return { counts, malformedLines };
}

function countCompleteRetainedTraces(
  scenario: Scenario,
  traceSpans: ReadonlyMap<string, ReadonlySet<string>>
): number {
  let count = 0;
  for (const spanNames of traceSpans.values()) {
    if (isCompleteRetainedTrace(scenario, spanNames)) {
      count += 1;
    }
  }
  return count;
}

function isCompleteRetainedTrace(
  scenario: Scenario,
  spanNames: ReadonlySet<string>
): boolean {
  return (
    scenario !== ScenarioValue.Slow ||
    (spanNames.size === 2 &&
      spanNames.has("ipc.list") &&
      spanNames.has("cl-desktop"))
  );
}

function* iterateSpans(payload: unknown): Generator<Record<string, unknown>> {
  const resourceSpans = asArray(get(payload, "resourceSpans"));
  for (const rs of resourceSpans) {
    for (const ss of asArray(get(rs, "scopeSpans"))) {
      for (const span of asArray(get(ss, "spans"))) {
        if (span && typeof span === "object") {
          yield span as Record<string, unknown>;
        }
      }
    }
  }
}

function scenarioOf(span: Record<string, unknown>): string | undefined {
  for (const attr of asArray(span.attributes)) {
    if (get(attr, "key") === SCENARIO_ATTRIBUTE_KEY) {
      const value = get(attr, "value");
      const stringValue = get(value, "stringValue");
      if (typeof stringValue === "string") {
        return stringValue;
      }
    }
  }
  return undefined;
}

function get(value: unknown, key: string): unknown {
  return value && typeof value === "object"
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export type LegResult = {
  readonly scenario: Scenario;
  readonly policyName: string;
  readonly sent: number;
  readonly retainedInFile: number;
  readonly decisionSampledTrue: number;
  readonly pass: boolean;
  readonly detail: string;
};

export type VerificationEvaluation = {
  readonly legs: readonly LegResult[];
  readonly pass: boolean;
};

export type EvaluateInput = {
  readonly manifest: readonly ScenarioManifestEntry[];
  readonly metrics: DecisionMetrics;
  readonly fileRetention: ReadonlyMap<Scenario, number>;
  readonly totalSent: number;
};

const BASELINE_MAX_RETAINED_FRACTION = 0.5;

export function evaluateLegs(input: EvaluateInput): VerificationEvaluation {
  const legs = input.manifest.map((entry) => evaluateLeg(entry, input));
  return { legs, pass: legs.every((leg) => leg.pass) };
}

type LegBase = Pick<
  LegResult,
  "scenario" | "policyName" | "sent" | "retainedInFile" | "decisionSampledTrue"
>;

const okOr = (ok: boolean, bad: string): string => (ok ? "ok" : bad);

function evaluateLeg(
  entry: ScenarioManifestEntry,
  input: EvaluateInput
): LegResult {
  const base: LegBase = {
    scenario: entry.scenario,
    policyName: entry.policyName,
    sent: entry.sent,
    retainedInFile: input.fileRetention.get(entry.scenario) ?? 0,
    decisionSampledTrue: input.metrics.get(entry.policyName)?.sampledTrue ?? 0,
  };

  return entry.expectation.kind === "always"
    ? evaluateAlwaysLeg(base)
    : evaluateBaselineLeg(
        base,
        entry.expectation.samplingPercentage,
        input.totalSent
      );
}

function evaluateAlwaysLeg(base: LegBase): LegResult {
  const fileOk = base.retainedInFile === base.sent;
  const metricOk = base.decisionSampledTrue === base.sent;
  const pass = fileOk && metricOk;
  const detail = pass
    ? `retained ${base.retainedInFile}/${base.sent} (100%); ${base.policyName} sampled=true ×${base.decisionSampledTrue}`
    : `expected 100% retention via ${base.policyName}: file ${base.retainedInFile}/${base.sent} (${okOr(fileOk, "MISMATCH")}), decision sampled=true ${base.decisionSampledTrue}/${base.sent} (${okOr(metricOk, "MISMATCH")})`;
  return { ...base, pass, detail };
}

function evaluateBaselineLeg(
  base: LegBase,
  samplingPercentage: number,
  totalSent: number
): LegResult {
  const fileFraction = base.sent === 0 ? 0 : base.retainedInFile / base.sent;
  const fileOk =
    base.sent > 0 &&
    base.retainedInFile > 0 &&
    fileFraction < BASELINE_MAX_RETAINED_FRACTION;
  const metricOk =
    base.decisionSampledTrue > 0 && base.decisionSampledTrue < totalSent;
  const pass = fileOk && metricOk;
  const pct = (fileFraction * 100).toFixed(1);
  const detail = pass
    ? `sampled ${base.retainedInFile}/${base.sent} (${pct}%; target ${samplingPercentage}%); ${base.policyName} sampled=true ×${base.decisionSampledTrue}/${totalSent} traces`
    : `expected a strict sampled subset (target ${samplingPercentage}%): file ${base.retainedInFile}/${base.sent} (${pct}%, ${okOr(fileOk, "OUT OF BAND")}), decision sampled=true ${base.decisionSampledTrue}/${totalSent} (${okOr(metricOk, "OUT OF BAND")})`;
  return { ...base, pass, detail };
}

export type ExportFileSettle = {
  readonly readExportFile: () => string;
  readonly wait: () => Promise<void>;
  readonly stableReads: number;
  readonly maxReads: number;
};

function sameCounts(
  a: ReadonlyMap<Scenario, number>,
  b: ReadonlyMap<Scenario, number>
): boolean {
  if (a.size !== b.size) {
    return false;
  }
  for (const [scenario, count] of a) {
    if (b.get(scenario) !== count) {
      return false;
    }
  }
  return true;
}

export async function settleExportedScenarioCounts(
  settle: ExportFileSettle
): Promise<ReadonlyMap<Scenario, number>> {
  let parsed = parseExport(settle.readExportFile());
  let unchanged = 0;
  for (let read = 1; read < settle.maxReads; read += 1) {
    await settle.wait();
    const next = parseExport(settle.readExportFile());
    unchanged = sameCounts(parsed.counts, next.counts) ? unchanged + 1 : 0;
    parsed = next;
    if (unchanged >= settle.stableReads) {
      assertParsedCleanly(parsed);
      return parsed.counts;
    }
  }
  throw new InconclusiveVerificationError(
    `export file never settled: whole-trace counts were still changing after ${settle.maxReads} reads (last read ${renderCounts(parsed.counts)}). The verification is INCONCLUSIVE — the exporter is still draining, so this is not a tail-sampling policy failure.`
  );
}

function assertParsedCleanly(parsed: ParsedExport): void {
  if (parsed.malformedLines > 0) {
    throw new InconclusiveVerificationError(
      `export file settled with ${parsed.malformedLines} unparseable line(s) (counts ${renderCounts(parsed.counts)}). The verification is INCONCLUSIVE — a corrupt record's trace cannot be told from one that never arrived, so no leg verdict is claimed.`
    );
  }
}

export class InconclusiveVerificationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InconclusiveVerificationError";
  }
}

type ParsedExport = {
  readonly counts: ReadonlyMap<Scenario, number>;
  readonly malformedLines: number;
};

function renderCounts(counts: ReadonlyMap<Scenario, number>): string {
  return [...counts]
    .map(([scenario, count]) => `${scenario}=${count}`)
    .join(", ");
}
