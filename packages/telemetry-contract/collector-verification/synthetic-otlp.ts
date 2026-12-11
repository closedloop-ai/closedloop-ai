import { createHash } from "node:crypto";
import { CollectorTailSamplingPolicy } from "../collector-tail-sampling-policy";

const SPAN_STATUS_UNSET = 0;
const SPAN_STATUS_ERROR = 2;

export const SCENARIO_ATTRIBUTE_KEY = "test.scenario";

export const Scenario = {
  Error: "error",
  ServerError: "server-error",
  Slow: "slow",
  Baseline: "baseline",
} as const;
export type Scenario = (typeof Scenario)[keyof typeof Scenario];

export type ScenarioExpectation =
  | { readonly kind: "always" }
  | { readonly kind: "sampled"; readonly samplingPercentage: number };

export type ScenarioManifestEntry = {
  readonly scenario: Scenario;
  readonly sent: number;
  readonly policyName: string;
  readonly expectation: ScenarioExpectation;
};

export type ScenarioCounts = {
  readonly errors: number;
  readonly serverErrors: number;
  readonly slow: number;
  readonly baseline: number;
};

export type OtlpTracePayload = {
  readonly resourceSpans: readonly Record<string, unknown>[];
};

export type SyntheticTraffic = {
  readonly payloads: readonly OtlpTracePayload[];
  readonly payloadDelaysMs: readonly number[];
  readonly manifest: readonly ScenarioManifestEntry[];
  readonly totalSent: number;
};

export type BuildOptions = {
  readonly baseTimeUnixNano: bigint;
};

function deterministicHexId(seed: string, bytes: number): string {
  return createHash("sha256")
    .update(seed)
    .digest("hex")
    .slice(0, bytes * 2);
}

function traceIdFor(index: number): string {
  return deterministicHexId(`tail-sampling-verify/trace/${index}`, 16);
}

function spanIdFor(index: number): string {
  return deterministicHexId(`tail-sampling-verify/span/${index}`, 8);
}

function childSpanIdFor(index: number): string {
  return deterministicHexId(`tail-sampling-verify/child-span/${index}`, 8);
}

function buildSpan(args: {
  readonly index: number;
  readonly scenario: Scenario;
  readonly baseTimeUnixNano: bigint;
  readonly durationNanos: bigint;
  readonly statusCode: number;
  readonly extraAttributes?: readonly Record<string, unknown>[];
}): Record<string, unknown> {
  const start = args.baseTimeUnixNano;
  const end = start + args.durationNanos;
  return {
    traceId: traceIdFor(args.index),
    spanId: spanIdFor(args.index),
    name: `synthetic-${args.scenario}`,
    kind: 2,
    startTimeUnixNano: start.toString(),
    endTimeUnixNano: end.toString(),
    attributes: [
      {
        key: SCENARIO_ATTRIBUTE_KEY,
        value: { stringValue: args.scenario },
      },
      ...(args.extraAttributes ?? []),
    ],
    status: { code: args.statusCode },
  };
}

function wrapTrace(span: Record<string, unknown>): OtlpTracePayload {
  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            {
              key: "service.name",
              value: { stringValue: "tail-sampling-verification" },
            },
          ],
        },
        scopeSpans: [
          {
            scope: { name: "collector-tail-sampling-verification" },
            spans: [span],
          },
        ],
      },
    ],
  };
}

export function buildScenarioTraces(
  counts: ScenarioCounts,
  options: BuildOptions
): SyntheticTraffic {
  const policy = CollectorTailSamplingPolicy;
  const fastDuration = 1_000_000n;
  const slowRootCloseDelayMs = policy.slowTraceLatencyThresholdMs + 1000;
  const slowRootDurationNanos = BigInt(slowRootCloseDelayMs) * 1_000_000n;
  const serverErrorStatus = policy.serverErrorStatusRange.min;

  const payloads: OtlpTracePayload[] = [];
  const payloadDelaysMs: number[] = [];
  let index = 0;

  const pushPayload = (payload: OtlpTracePayload, delayBeforeMs = 0): void => {
    payloads.push(payload);
    payloadDelaysMs.push(delayBeforeMs);
  };

  const push = (n: number, make: (i: number) => OtlpTracePayload): void => {
    for (let i = 0; i < n; i += 1) {
      pushPayload(make(index));
      index += 1;
    }
  };

  push(counts.errors, (i) =>
    wrapTrace(
      buildSpan({
        index: i,
        scenario: Scenario.Error,
        baseTimeUnixNano: options.baseTimeUnixNano,
        durationNanos: fastDuration,
        statusCode: SPAN_STATUS_ERROR,
      })
    )
  );

  push(counts.serverErrors, (i) =>
    wrapTrace(
      buildSpan({
        index: i,
        scenario: Scenario.ServerError,
        baseTimeUnixNano: options.baseTimeUnixNano,
        durationNanos: fastDuration,
        statusCode: SPAN_STATUS_UNSET,
        extraAttributes: [
          {
            key: policy.serverErrorAttributeKey,
            value: { intValue: String(serverErrorStatus) },
          },
        ],
      })
    )
  );

  const delayedRootPayloads: OtlpTracePayload[] = [];
  for (let i = 0; i < counts.slow; i += 1) {
    const traceIndex = index;
    index += 1;
    const root = buildSpan({
      index: traceIndex,
      scenario: Scenario.Slow,
      baseTimeUnixNano: options.baseTimeUnixNano,
      durationNanos: slowRootDurationNanos,
      statusCode: SPAN_STATUS_UNSET,
    });
    const child = {
      ...buildSpan({
        index: traceIndex,
        scenario: Scenario.Slow,
        baseTimeUnixNano: options.baseTimeUnixNano,
        durationNanos: fastDuration,
        statusCode: SPAN_STATUS_UNSET,
      }),
      spanId: childSpanIdFor(traceIndex),
      name: "ipc.list",
      parentSpanId: root.spanId,
    };
    pushPayload(wrapTrace(child));
    delayedRootPayloads.push(wrapTrace({ ...root, name: "cl-desktop" }));
  }

  for (const [rootIndex, rootPayload] of delayedRootPayloads.entries()) {
    pushPayload(rootPayload, rootIndex === 0 ? slowRootCloseDelayMs : 0);
  }

  push(counts.baseline, (i) =>
    wrapTrace(
      buildSpan({
        index: i,
        scenario: Scenario.Baseline,
        baseTimeUnixNano: options.baseTimeUnixNano,
        durationNanos: fastDuration,
        statusCode: SPAN_STATUS_UNSET,
      })
    )
  );

  const manifest: ScenarioManifestEntry[] = [
    {
      scenario: Scenario.Error,
      sent: counts.errors,
      policyName: policy.policyNames.errorStatus,
      expectation: { kind: "always" },
    },
    {
      scenario: Scenario.ServerError,
      sent: counts.serverErrors,
      policyName: policy.policyNames.serverErrors,
      expectation: { kind: "always" },
    },
    {
      scenario: Scenario.Slow,
      sent: counts.slow,
      policyName: policy.policyNames.slow,
      expectation: { kind: "always" },
    },
    {
      scenario: Scenario.Baseline,
      sent: counts.baseline,
      policyName: policy.policyNames.baseline,
      expectation: {
        kind: "sampled",
        samplingPercentage: policy.baselineSamplingPercentage,
      },
    },
  ];

  return {
    payloads,
    payloadDelaysMs,
    manifest,
    totalSent:
      counts.errors + counts.serverErrors + counts.slow + counts.baseline,
  };
}
