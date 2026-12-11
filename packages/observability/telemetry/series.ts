import {
  DEFAULT_DD_SITE,
  isAllowedDatadogSite,
} from "@repo/api/src/types/datadog-sites";
import { isRetryableDatadogStatus } from "../datadog-retry";
import { keys } from "../keys";
import { log } from "../log";

export const DatadogMetricType = {
  Count: 1,
  Gauge: 3,
} as const;
export type DatadogMetricType =
  (typeof DatadogMetricType)[keyof typeof DatadogMetricType];

export type DatadogSeries = {
  metric: string;
  type: DatadogMetricType;
  points: { timestamp: number; value: number }[];
  tags?: string[];
  interval?: number;
};

export const SeriesSubmitStatus = {
  Ok: "ok",
  NotConfigured: "not_configured",
  DisallowedSite: "disallowed_site",
  Rejected: "rejected",
} as const;
export type SeriesSubmitStatus =
  (typeof SeriesSubmitStatus)[keyof typeof SeriesSubmitStatus];

const SERIES_TIMEOUT_MS = 10_000;

const SERIES_MAX_RETRIES = 2;
const SERIES_RETRY_BACKOFF_MS = 200;

const RETRY_ATTEMPT = "retry" as const;
type AttemptOutcome = SeriesSubmitStatus | typeof RETRY_ATTEMPT;

export async function submitSeries(
  series: readonly DatadogSeries[],
  logTag: string,
  options: { maxRetries?: number } = {}
): Promise<SeriesSubmitStatus> {
  const maxRetries = Math.max(0, options.maxRetries ?? SERIES_MAX_RETRIES);
  const { DD_API_KEY, DD_SITE } = keys();
  if (!DD_API_KEY) {
    log.info(`${logTag} DD_API_KEY not configured — not submitting series`);
    return SeriesSubmitStatus.NotConfigured;
  }

  const site = DD_SITE || DEFAULT_DD_SITE;
  if (!isAllowedDatadogSite(site)) {
    console.error(
      `${logTag} DD_SITE is not an allowed Datadog site — emitting nothing`,
      { site }
    );
    return SeriesSubmitStatus.DisallowedSite;
  }

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (attempt > 0) {
      await sleep(SERIES_RETRY_BACKOFF_MS * attempt);
    }

    const outcome = await attemptSubmit(series, site, DD_API_KEY, logTag);
    if (outcome !== RETRY_ATTEMPT) {
      return outcome;
    }
  }

  log.warn(`${logTag} series submission failed after retries`, {
    attempts: maxRetries + 1,
    metrics: series.map((entry) => entry.metric),
  });
  return SeriesSubmitStatus.Rejected;
}

export function seriesWorstCaseMs(maxRetries = SERIES_MAX_RETRIES): number {
  const attempts = Math.max(0, maxRetries) + 1;
  let backoff = 0;
  for (let attempt = 1; attempt <= Math.max(0, maxRetries); attempt++) {
    backoff += SERIES_RETRY_BACKOFF_MS * attempt;
  }
  return attempts * SERIES_TIMEOUT_MS + backoff;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function attemptSubmit(
  series: readonly DatadogSeries[],
  site: string,
  apiKey: string,
  logTag: string
): Promise<AttemptOutcome> {
  try {
    const response = await fetch(`https://api.${site}/api/v2/series`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "DD-API-KEY": apiKey,
      },
      body: JSON.stringify({ series }),
      signal: AbortSignal.timeout(SERIES_TIMEOUT_MS),
      redirect: "error",
    });

    if (response.ok) {
      return SeriesSubmitStatus.Ok;
    }

    if (isRetryableDatadogStatus(response.status)) {
      return RETRY_ATTEMPT;
    }

    log.warn(`${logTag} Datadog rejected the series submission`, {
      status: response.status,
      metrics: series.map((entry) => entry.metric),
    });
    return SeriesSubmitStatus.Rejected;
  } catch (error) {
    log.warn(`${logTag} series submission failed (transport error)`, {
      errorName: error instanceof Error ? error.name : "unknown",
      metrics: series.map((entry) => entry.metric),
    });
    return RETRY_ATTEMPT;
  }
}
