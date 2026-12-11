import { z } from "zod";

import type { SessionLimitsSnapshot } from "../../shared/session-limits-channel.js";
import { requireHttps } from "../util/require-https.js";
import { mapUtilizationResponse } from "./utilization.js";

export const USAGE_API_HOST = "api.anthropic.com";

export const USAGE_API_URL = `https://${USAGE_API_HOST}/api/oauth/usage`;

export const USAGE_API_TIMEOUT_MS = 5000;

const USAGE_PAYLOAD_KEYS: readonly string[] = [
  "five_hour",
  "seven_day",
  "seven_day_oauth_apps",
  "seven_day_opus",
  "seven_day_sonnet",
  "cinder_cove",
  "extra_usage",
  "limits",
];

const usageWindowValidator = z
  .object({
    utilization: z.number().finite().nullish(),
    resets_at: z.union([z.string(), z.number()]).nullish(),
  })
  .nullish();

const usageResponseValidator = z.object({
  five_hour: usageWindowValidator,
  seven_day: usageWindowValidator,
  seven_day_opus: usageWindowValidator,
  seven_day_sonnet: usageWindowValidator,
  extra_usage: z
    .object({
      is_enabled: z.boolean().nullish(),
      monthly_limit: z.number().finite().nullish(),
      used_credits: z.number().finite().nullish(),
      utilization: z.number().finite().nullish(),
    })
    .nullish(),
});

export const UsageFetchFailure = {
  NoCredential: "no_credential",
  Unauthorized: "unauthorized",
  Network: "network",
  HttpError: "http_error",
  UnrecognizedShape: "unrecognized_shape",
} as const;
export type UsageFetchFailure =
  (typeof UsageFetchFailure)[keyof typeof UsageFetchFailure];

export type UsageFetchResult =
  | { ok: true; snapshot: SessionLimitsSnapshot }
  | { ok: false; reason: UsageFetchFailure };

export type UsageFetchResponse = {
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
};
export type UsageFetchLike = (
  url: string,
  init: {
    method: "GET";
    headers: Record<string, string>;
    signal?: AbortSignal;
    redirect: "error";
  }
) => Promise<UsageFetchResponse>;

export type UsageApiClientDeps = {
  readAccessToken: () => string | null;
  fetchImpl?: UsageFetchLike;
  nowIso: () => string;
  timeoutMs?: number;
};

const DEFAULT_USAGE_FETCH: UsageFetchLike = async (url, init) => {
  const response = await fetch(url, init);
  return {
    ok: response.ok,
    status: response.status,
    json: () => response.json(),
  };
};

function looksLikeUsagePayload(body: unknown): boolean {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return false;
  }
  return USAGE_PAYLOAD_KEYS.some((key) => key in body);
}

export async function fetchUsageSnapshot(
  deps: UsageApiClientDeps
): Promise<UsageFetchResult> {
  const accessToken = deps.readAccessToken();
  if (accessToken === null) {
    return { ok: false, reason: UsageFetchFailure.NoCredential };
  }

  requireHttps(USAGE_API_URL, "Usage API URL");

  const controller = new AbortController();
  const timer = setTimeout(
    () => controller.abort(),
    deps.timeoutMs ?? USAGE_API_TIMEOUT_MS
  );

  try {
    const fetchImpl = deps.fetchImpl ?? DEFAULT_USAGE_FETCH;
    const response = await fetchImpl(USAGE_API_URL, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      signal: controller.signal,
      redirect: "error",
    });

    if (response.status === 401 || response.status === 403) {
      return { ok: false, reason: UsageFetchFailure.Unauthorized };
    }
    if (!response.ok) {
      return { ok: false, reason: UsageFetchFailure.HttpError };
    }

    let body: unknown;
    try {
      body = await response.json();
    } catch {
      return { ok: false, reason: UsageFetchFailure.UnrecognizedShape };
    }
    if (!looksLikeUsagePayload(body)) {
      return { ok: false, reason: UsageFetchFailure.UnrecognizedShape };
    }

    const parsed = usageResponseValidator.safeParse(body);
    if (!parsed.success) {
      return { ok: false, reason: UsageFetchFailure.UnrecognizedShape };
    }

    return {
      ok: true,
      snapshot: mapUtilizationResponse(parsed.data, deps.nowIso()),
    };
  } catch {
    return { ok: false, reason: UsageFetchFailure.Network };
  } finally {
    clearTimeout(timer);
  }
}
