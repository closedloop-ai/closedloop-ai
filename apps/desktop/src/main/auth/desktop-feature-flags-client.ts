import {
  DESKTOP_ANONYMOUS_FEATURE_FLAGS_PATH,
  DESKTOP_FEATURE_FLAGS_NODE_UUID_HEADER,
  type DesktopFeatureFlagAssignment,
} from "@repo/api/src/types/desktop-feature-flags";
import { z } from "zod";
import {
  fetchSessionJson,
  type SessionFetchOptions,
  unwrapApiEnvelope,
} from "../util/api-response-utils.js";
import { fetchJsonAndParse } from "../util/fetch-json-and-parse.js";

export type DesktopFeatureFlagsFetchOptions = SessionFetchOptions;

const REQUEST_TIMEOUT_MS = 10_000;

const desktopFeatureFlagAssignmentShape = {
  userId: z.string(),
  resolved: z.boolean(),
  flags: z.record(z.string(), z.boolean()),
  organizationEvaluated: z.array(z.string()).optional().catch(undefined),
} satisfies Record<keyof DesktopFeatureFlagAssignment, z.ZodTypeAny>;

const desktopFeatureFlagAssignmentSchema = z.object(
  desktopFeatureFlagAssignmentShape
);

export function fetchDesktopFeatureFlags(
  options: DesktopFeatureFlagsFetchOptions
): Promise<DesktopFeatureFlagAssignment | null> {
  return fetchSessionJson(
    options,
    "/desktop/feature-flags",
    desktopFeatureFlagAssignmentSchema,
    {
      headers: { Accept: "application/json" },
      timeoutMs: REQUEST_TIMEOUT_MS,
    }
  );
}

export type AnonymousDesktopFeatureFlagsSource = {
  fetch?: typeof fetch;
  getApiOrigin: () => string | undefined;
  getNodeUuid: () => string;
};

let anonymousSource: AnonymousDesktopFeatureFlagsSource | null = null;

export function publishAnonymousDesktopFeatureFlagsSource(
  source: AnonymousDesktopFeatureFlagsSource | null
): void {
  anonymousSource = source;
}

export function fetchAnonymousDesktopFeatureFlags(): Promise<DesktopFeatureFlagAssignment | null> {
  const source = anonymousSource;
  const apiOrigin = source?.getApiOrigin();
  if (!(source && apiOrigin)) {
    return Promise.resolve(null);
  }
  return fetchJsonAndParse(
    DESKTOP_ANONYMOUS_FEATURE_FLAGS_PATH,
    desktopFeatureFlagAssignmentSchema,
    {
      apiOrigin,
      token: null,
      unwrap: unwrapApiEnvelope,
      sentinel: null,
      headers: {
        Accept: "application/json",
        [DESKTOP_FEATURE_FLAGS_NODE_UUID_HEADER]: source.getNodeUuid(),
      },
      timeoutMs: REQUEST_TIMEOUT_MS,
      fetchImpl: source.fetch,
    }
  );
}
