import "server-only";
import { log } from "@repo/observability/log";
import {
  baseUrlDuplicatesDeliveryPath,
  hasQueryOrFragment,
  PENSERO_DELIVERY_PATH,
  PenseroCredentialSource,
  resolvePenseroCredential,
} from "./credential";
import type { PenseroDeliverySegment } from "./delivery-contract";
import { extractDeliverySegment } from "./delivery-extractor";
import { keys } from "./keys";
import { type PinnedTransport, pinnedFetch } from "./pinned-egress";

const DELIVERY_PATH = PENSERO_DELIVERY_PATH;

const TRAILING_SLASHES_RE = /\/+$/;

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

const CONTINUATION_KEYS = [
  "next",
  "next_cursor",
  "nextCursor",
  "has_more",
  "hasMore",
  "count",
  "total",
] as const;

export const SegmentCompleteness = {
  Unverified: "unverified",
  TruncationSignalled: "truncation_signalled",
} as const;
export type SegmentCompleteness =
  (typeof SegmentCompleteness)[keyof typeof SegmentCompleteness];

export type FetchedDeliverySegment = {
  readonly segment: PenseroDeliverySegment;
  readonly completeness: SegmentCompleteness;
  readonly continuationKeysSeen: readonly string[];
};

export type FetchDeliveryOptions = {
  readonly startDate: string;
  readonly endDate: string;
  readonly teamIdentifiers?: readonly string[];
  readonly signal?: AbortSignal;
  readonly requestTimeoutMs?: number;
  readonly fetchImpl?: PinnedTransport;
  readonly credential?: PenseroRequestCredential;
};

export type PenseroRequestCredential = {
  readonly token: string;
  readonly baseUrl: string;
  readonly baseUrlSource?: PenseroCredentialSource;
};

function getRequiredConfig(): PenseroRequestCredential {
  const config = keys();
  const resolved = resolvePenseroCredential({
    env: {
      token: config.PENSERO_API_TOKEN,
      baseUrl: config.PENSERO_API_BASE_URL,
    },
  });
  if (!resolved) {
    throw new Error(
      "Pensero integration not configured. Set PENSERO_API_TOKEN (a tk_<public>:sk_<secret> token)."
    );
  }
  return {
    token: resolved.token,
    baseUrl: resolved.baseUrl,
    baseUrlSource: resolved.baseUrlSource,
  };
}

export function resolveDeliveryUrl(
  baseUrl: string,
  options: Pick<
    FetchDeliveryOptions,
    "startDate" | "endDate" | "teamIdentifiers"
  >
): string {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new Error(
      `Pensero base URL is not a valid absolute URL: "${baseUrl}".`
    );
  }
  if (hasQueryOrFragment(base)) {
    throw new Error(
      "Pensero base URL must not contain a query string or fragment; set PENSERO_API_BASE_URL to a plain origin/path (e.g. https://pensero.ai/api)."
    );
  }
  base.pathname = base.pathname.replace(TRAILING_SLASHES_RE, "");
  const url = new URL(`${base.origin}${base.pathname}${DELIVERY_PATH}`);
  url.searchParams.set("start_date", options.startDate);
  url.searchParams.set("end_date", options.endDate);
  const teamIdentifiers = options.teamIdentifiers ?? [];
  if (teamIdentifiers.length > 0) {
    url.searchParams.set("team_identifiers", teamIdentifiers.join(","));
  }
  return url.toString();
}

export function observedContinuationKeys(json: unknown): string[] {
  if (typeof json !== "object" || json === null) {
    return [];
  }
  return CONTINUATION_KEYS.filter((key) => Object.hasOwn(json, key));
}

function buildRequestSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number
): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  return callerSignal
    ? AbortSignal.any([callerSignal, timeoutSignal])
    : timeoutSignal;
}

export async function fetchDeliverySegment(
  options: FetchDeliveryOptions
): Promise<FetchedDeliverySegment> {
  const { token, baseUrl, baseUrlSource } =
    options.credential ?? getRequiredConfig();
  const url = resolveDeliveryUrl(baseUrl, options);
  const deliveryPath = deliveryRequestPath(url);
  const basePathSegments = configuredBasePathSegments(url);
  const requestTimeoutMs = Math.max(
    1,
    options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
  );
  const doFetch = options.fetchImpl ?? transportFor(baseUrlSource);

  const response = await doFetch(url, {
    headers: {
      "X-Auth-Token": token,
      Accept: "application/json",
    },
    redirect: "error",
    signal: buildRequestSignal(options.signal, requestTimeoutMs),
  });

  if (!response.ok) {
    log.error("[pensero/delivery] Delivery fetch failed", {
      status: response.status,
      deliveryPath,
      basePathSegments,
      startDate: options.startDate,
      endDate: options.endDate,
    });
    throw new PenseroDeliveryRequestError(
      response.status,
      basePathSegments,
      baseUrlDuplicatesDeliveryPath(baseUrl)
    );
  }

  const json: unknown = await response.json();
  const continuationKeysSeen = observedContinuationKeys(json);
  const segment = extractDeliverySegment(json);

  if (continuationKeysSeen.length > 0) {
    log.error(
      "[pensero/delivery] Delivery response carries continuation keys",
      {
        continuationKeysSeen,
        startDate: options.startDate,
        endDate: options.endDate,
      }
    );
  }

  return {
    segment,
    completeness:
      continuationKeysSeen.length > 0
        ? SegmentCompleteness.TruncationSignalled
        : SegmentCompleteness.Unverified,
    continuationKeysSeen,
  };
}

export function deliveryRequestPath(url: string): string {
  return new URL(url).pathname;
}

export function configuredBasePathSegments(url: string): number {
  const path = new URL(url).pathname;
  const basePath = path.endsWith(DELIVERY_PATH)
    ? path.slice(0, -DELIVERY_PATH.length)
    : path;
  return basePath.split("/").filter((segment) => segment.length > 0).length;
}

export class PenseroDeliveryRequestError extends Error {
  readonly status: number;
  readonly basePathSegments: number;
  readonly baseDuplicatesDeliveryPath: boolean;

  constructor(
    status: number,
    basePathSegments: number,
    baseDuplicatesDeliveryPath = false
  ) {
    super(
      `Pensero delivery request failed: ${status} (endpoint=${DELIVERY_PATH} basePathSegments=${basePathSegments})${
        baseDuplicatesDeliveryPath ? DUPLICATED_PATH_HINT : ""
      }`
    );
    this.name = "PenseroDeliveryRequestError";
    this.status = status;
    this.basePathSegments = basePathSegments;
    this.baseDuplicatesDeliveryPath = baseDuplicatesDeliveryPath;
  }
}

const DUPLICATED_PATH_HINT = ` — the base URL already ends in ${PENSERO_DELIVERY_PATH}; set it to the API root, not the full request URL.`;

function transportFor(
  baseUrlSource: PenseroCredentialSource | undefined
): PinnedTransport {
  const operatorChosen =
    baseUrlSource === PenseroCredentialSource.Environment ||
    baseUrlSource === PenseroCredentialSource.Default;
  return operatorChosen ? fetch : pinnedFetch;
}
