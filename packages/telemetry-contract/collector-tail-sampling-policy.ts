import { TelemetryAttribute } from "./src/attributes";

export type CollectorTailSamplingPolicy = {
  readonly decisionWaitSeconds: number;
  readonly numTraces: number;
  readonly expectedNewTracesPerSec: number;
  readonly slowTraceLatencyThresholdMs: number;
  readonly baselineSamplingPercentage: number;
  readonly serverErrorAttributeKey: string;
  readonly serverErrorStatusRange: {
    readonly min: number;
    readonly max: number;
  };
  readonly decisionCache: {
    readonly sampledCacheSize: number;
    readonly nonSampledCacheSize: number;
  };
  readonly policyNames: {
    readonly errorStatus: string;
    readonly serverErrors: string;
    readonly slow: string;
    readonly baseline: string;
  };
};

export const ERROR_STATUS_CODE = "ERROR";

export const CollectorTailSamplingPolicy: CollectorTailSamplingPolicy = {
  decisionWaitSeconds: 310,
  numTraces: 62_000,
  expectedNewTracesPerSec: 200,
  slowTraceLatencyThresholdMs: 240_000,
  baselineSamplingPercentage: 10,
  serverErrorAttributeKey: TelemetryAttribute.HttpResponseStatusCode,
  serverErrorStatusRange: { min: 500, max: 599 },
  decisionCache: {
    sampledCacheSize: 100_000,
    nonSampledCacheSize: 100_000,
  },
  policyNames: {
    errorStatus: "keep-error-status",
    serverErrors: "keep-server-errors",
    slow: "keep-slow",
    baseline: "baseline",
  },
};

export function assertValidPolicy(policy: CollectorTailSamplingPolicy): void {
  const problems: string[] = [];

  const requirePositiveInt = (label: string, value: number): void => {
    if (!Number.isInteger(value) || value <= 0) {
      problems.push(`${label} must be a positive integer (got ${value}).`);
    }
  };

  requirePositiveInt("decisionWaitSeconds", policy.decisionWaitSeconds);
  requirePositiveInt("numTraces", policy.numTraces);
  requirePositiveInt("expectedNewTracesPerSec", policy.expectedNewTracesPerSec);
  if (
    policy.numTraces <
    policy.decisionWaitSeconds * policy.expectedNewTracesPerSec
  ) {
    problems.push(
      `numTraces must be >= decisionWaitSeconds * expectedNewTracesPerSec (got ${policy.numTraces} < ${policy.decisionWaitSeconds * policy.expectedNewTracesPerSec}).`
    );
  }
  requirePositiveInt(
    "slowTraceLatencyThresholdMs",
    policy.slowTraceLatencyThresholdMs
  );
  if (policy.slowTraceLatencyThresholdMs >= policy.decisionWaitSeconds * 1000) {
    problems.push(
      `slowTraceLatencyThresholdMs must be < decisionWaitSeconds * 1000: a desktop activity root that outlives the decision window is voted on before it arrives, so no trace presents a wider buffered timestamp span and keep-slow could never fire (got ${policy.slowTraceLatencyThresholdMs} >= ${policy.decisionWaitSeconds * 1000}).`
    );
  }
  requirePositiveInt(
    "decisionCache.sampledCacheSize",
    policy.decisionCache.sampledCacheSize
  );
  requirePositiveInt(
    "decisionCache.nonSampledCacheSize",
    policy.decisionCache.nonSampledCacheSize
  );

  if (
    !Number.isInteger(policy.baselineSamplingPercentage) ||
    policy.baselineSamplingPercentage < 0 ||
    policy.baselineSamplingPercentage > 100
  ) {
    problems.push(
      `baselineSamplingPercentage must be an integer in [0, 100] (got ${policy.baselineSamplingPercentage}).`
    );
  }

  const { min, max } = policy.serverErrorStatusRange;
  const isHttpStatus = (value: number): boolean =>
    Number.isInteger(value) && value >= 100 && value <= 599;
  if (!(isHttpStatus(min) && isHttpStatus(max) && min <= max)) {
    problems.push(
      `serverErrorStatusRange must be an ordered HTTP status range within [100, 599] (got ${min}..${max}).`
    );
  }

  const names = Object.values(policy.policyNames);
  if (names.some((name) => name.trim().length === 0)) {
    problems.push("policy names must be non-empty.");
  }
  if (new Set(names).size !== names.length) {
    problems.push(`policy names must be unique (got ${names.join(", ")}).`);
  }

  if (problems.length > 0) {
    throw new Error(
      `Invalid collector tail-sampling policy:\n- ${problems.join("\n- ")}`
    );
  }
}
