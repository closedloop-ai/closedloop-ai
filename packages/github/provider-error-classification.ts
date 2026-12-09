import { z } from "zod";
import {
  GitHubOperationProviderResultStatus,
  type GitHubProviderResult,
  GitHubProviderResultStatus,
  type GitHubUserTokenProviderResult,
  GitHubUserTokenProviderResultStatus,
} from "./provider-result.ts";

export type GitHubProviderErrorClassification =
  | {
      status: typeof GitHubProviderResultStatus.ProviderRateLimit;
      retryAfterSeconds: number | null;
    }
  | {
      status: typeof GitHubProviderResultStatus.ProviderPermissionFiltered;
    }
  | { status: typeof GitHubProviderResultStatus.ProviderUnavailable };

export function getGitHubRetryAfterSeconds(
  error: unknown,
  nowMs = Date.now()
): number | null {
  const retryAfter = getGitHubErrorHeader(error, "retry-after");
  const retryAfterSeconds = parseRetryAfterHeader(retryAfter, nowMs);
  if (retryAfterSeconds !== null) {
    return retryAfterSeconds;
  }

  const resetEpoch = getGitHubErrorHeader(error, "x-ratelimit-reset");
  if (!resetEpoch) {
    return null;
  }
  const resetSeconds = Number(resetEpoch);
  if (!(Number.isFinite(resetSeconds) && resetSeconds > 0)) {
    return null;
  }
  const secondsUntilReset = Math.ceil((resetSeconds * 1000 - nowMs) / 1000);
  return secondsUntilReset > 0 ? secondsUntilReset : null;
}

export function classifyGitHubProviderError(
  error: unknown,
  nowMs = Date.now()
): GitHubProviderErrorClassification {
  const status = getGitHubErrorStatus(error);
  const retryAfterSeconds = getGitHubRetryAfterSeconds(error, nowMs);
  if (
    status === 429 ||
    (status === 403 &&
      (retryAfterSeconds !== null || hasGitHubRateLimitEvidence(error))) ||
    hasGitHubRateLimitEvidence(error)
  ) {
    return {
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds,
    };
  }
  if (status === 403) {
    return {
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    };
  }
  return { status: GitHubProviderResultStatus.ProviderUnavailable };
}

export type GitHubOperationProviderFailure =
  | {
      status: typeof GitHubProviderResultStatus.ProviderRateLimit;
      retryAfterSeconds: number | null;
    }
  | { status: typeof GitHubProviderResultStatus.ProviderPermissionFiltered }
  | { status: typeof GitHubProviderResultStatus.CredentialUnauthorized }
  | { status: typeof GitHubOperationProviderResultStatus.InvalidResponse }
  | { status: typeof GitHubProviderResultStatus.ProviderUnavailable };

const RETRYABLE_GITHUB_HTTP_STATUSES = new Set([408, 500, 502, 503, 504]);

export function classifyGitHubRepositoryAccessProbeError(
  error: unknown,
  nowMs = Date.now()
):
  | GitHubOperationProviderFailure
  | { status: typeof GitHubProviderResultStatus.ProviderRepoNotFound } {
  const status = getGitHubErrorStatus(error);
  if (status === 404) {
    return { status: GitHubProviderResultStatus.ProviderRepoNotFound };
  }
  if (status === 401) {
    return { status: GitHubProviderResultStatus.CredentialUnauthorized };
  }
  return classifyStructuredGitHubOperationFailure(error, nowMs);
}

export function classifyGitHubInstallationClientAcquisitionError(
  error: unknown,
  nowMs = Date.now()
):
  | GitHubOperationProviderFailure
  | { status: typeof GitHubProviderResultStatus.ProviderInstallationNotFound } {
  const status = getGitHubErrorStatus(error);
  if (status === 404) {
    return { status: GitHubProviderResultStatus.ProviderInstallationNotFound };
  }
  if (status === 401) {
    return { status: GitHubProviderResultStatus.CredentialUnauthorized };
  }
  return classifyStructuredGitHubOperationFailure(error, nowMs);
}

function classifyStructuredGitHubOperationFailure(
  error: unknown,
  nowMs: number
): GitHubOperationProviderFailure {
  const status = getGitHubErrorStatus(error);
  const retryAfterSeconds = getGitHubRetryAfterSeconds(error, nowMs);
  if (
    status === 429 ||
    retryAfterSeconds !== null ||
    hasStructuredRateLimitEvidence(error)
  ) {
    return {
      status: GitHubProviderResultStatus.ProviderRateLimit,
      retryAfterSeconds,
    };
  }
  if (status === 403) {
    return {
      status: GitHubProviderResultStatus.ProviderPermissionFiltered,
    };
  }
  if (status === null) {
    return {
      status: hasMalformedStructuredStatus(error)
        ? GitHubOperationProviderResultStatus.InvalidResponse
        : GitHubProviderResultStatus.ProviderUnavailable,
    };
  }
  if (RETRYABLE_GITHUB_HTTP_STATUSES.has(status)) {
    return { status: GitHubProviderResultStatus.ProviderUnavailable };
  }
  return { status: GitHubOperationProviderResultStatus.InvalidResponse };
}

function hasMalformedStructuredStatus(error: unknown): boolean {
  if (!(error && typeof error === "object")) {
    return false;
  }
  if (Reflect.has(error, "status")) {
    return typeof Reflect.get(error, "status") !== "number";
  }
  if (!Reflect.has(error, "response")) {
    return false;
  }
  const response = Reflect.get(error, "response");
  return !(
    response &&
    typeof response === "object" &&
    typeof Reflect.get(response, "status") === "number"
  );
}

export function toGitHubProviderFailure(
  error: unknown
): Exclude<
  GitHubProviderResult<never>,
  { status: typeof GitHubProviderResultStatus.Success }
> {
  const classification = classifyGitHubProviderError(error);
  if (
    classification.status === GitHubProviderResultStatus.ProviderRateLimit ||
    classification.status ===
      GitHubProviderResultStatus.ProviderPermissionFiltered
  ) {
    return classification;
  }
  return { status: GitHubProviderResultStatus.ProviderUnavailable };
}

export function toGitHubUserTokenProviderFailure(
  error: unknown
): Exclude<
  GitHubUserTokenProviderResult<never>,
  { status: typeof GitHubProviderResultStatus.Success }
> {
  const classification = classifyGitHubProviderError(error);
  if (classification.status === GitHubProviderResultStatus.ProviderRateLimit) {
    return classification;
  }
  const status = getGitHubErrorStatus(error);
  if (status === 401) {
    return {
      status: GitHubUserTokenProviderResultStatus.CredentialUnauthorized,
    };
  }
  if (status === 403) {
    return {
      status: GitHubUserTokenProviderResultStatus.CredentialInsufficientScope,
    };
  }
  return { status: GitHubProviderResultStatus.ProviderUnavailable };
}

function parseRetryAfterHeader(value: string | null, nowMs: number) {
  if (!value) {
    return null;
  }
  const numericSeconds = Number(value);
  if (Number.isFinite(numericSeconds) && numericSeconds > 0) {
    return Math.ceil(numericSeconds);
  }
  const dateMs = Date.parse(value);
  if (Number.isNaN(dateMs)) {
    return null;
  }
  const secondsUntilDate = Math.ceil((dateMs - nowMs) / 1000);
  return secondsUntilDate > 0 ? secondsUntilDate : null;
}

function getGitHubErrorStatus(error: unknown): number | null {
  if (!(error && typeof error === "object")) {
    return null;
  }
  const directStatus = Reflect.get(error, "status");
  if (typeof directStatus === "number") {
    return directStatus;
  }
  const response = Reflect.get(error, "response");
  if (response && typeof response === "object") {
    const responseStatus = Reflect.get(response, "status");
    return typeof responseStatus === "number" ? responseStatus : null;
  }
  return null;
}

function getGitHubErrorHeader(
  error: unknown,
  headerName: string
): string | null {
  if (!(error && typeof error === "object")) {
    return null;
  }
  const directHeaders = Reflect.get(error, "headers");
  const directValue = getHeaderValue(directHeaders, headerName);
  if (directValue) {
    return directValue;
  }
  const response = Reflect.get(error, "response");
  if (!(response && typeof response === "object")) {
    return null;
  }
  return getHeaderValue(Reflect.get(response, "headers"), headerName);
}

function getHeaderValue(headers: unknown, headerName: string): string | null {
  if (!(headers && typeof headers === "object")) {
    return null;
  }
  const getter = Reflect.get(headers, "get");
  if (typeof getter === "function") {
    const value = getter.call(headers, headerName);
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }
  const lowerHeaderName = headerName.toLowerCase();
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== lowerHeaderName) {
      continue;
    }
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }
  return null;
}

function hasGitHubRateLimitEvidence(error: unknown): boolean {
  const text = getGitHubErrorText(error).toLowerCase();
  return (
    text.includes("rate limit") ||
    text.includes("rate_limited") ||
    text.includes("rate-limited") ||
    text.includes("ratelimit") ||
    text.includes("secondary rate")
  );
}

function getGitHubErrorText(error: unknown): string {
  if (!(error && typeof error === "object")) {
    return "";
  }
  const messages: string[] = [];
  pushStringProperty(messages, error, "message");
  pushStringProperty(messages, error, "reason");
  const errors = Reflect.get(error, "errors");
  if (Array.isArray(errors)) {
    for (const item of errors) {
      pushErrorItemText(messages, item);
    }
  }
  return messages.join(" ");
}

function pushErrorItemText(messages: string[], item: unknown) {
  if (!(item && typeof item === "object")) {
    return;
  }
  pushStringProperty(messages, item, "message");
  pushStringProperty(messages, item, "type");
  pushStringProperty(messages, item, "reason");
}

function pushStringProperty(
  messages: string[],
  source: object,
  property: string
) {
  const value = Reflect.get(source, property);
  if (typeof value === "string") {
    messages.push(value);
  }
}

export function classifyRepositoryAccessFailure(
  error: unknown,
  pagesFetched: number
): GitHubBundledRepositoryAccessFailure | null {
  if (pagesFetched > 0) {
    return null;
  }
  if (hasStructuredRateLimitEvidence(error)) {
    return null;
  }
  const envelope = graphqlResponseEnvelopeSchema.safeParse(error);
  if (!envelope.success) {
    return null;
  }
  if (!isRepositorySelectionUnresolved(envelope.data)) {
    return null;
  }
  return classifyRepositoryRootedGraphqlError(envelope.data);
}

const graphqlErrorEntrySchema = z.object({
  type: z.string().optional(),
  path: z.array(z.union([z.string(), z.number()])).optional(),
});

const graphqlResponseEnvelopeSchema = z.object({
  data: z.record(z.string(), z.unknown()).nullable().optional(),
  errors: z.array(graphqlErrorEntrySchema).optional(),
});

type GraphqlResponseEnvelope = z.infer<typeof graphqlResponseEnvelopeSchema>;

function hasStructuredRateLimitEvidence(error: unknown): boolean {
  if (getGitHubErrorStatus(error) === 429) {
    return true;
  }
  if (getGitHubRetryAfterSeconds(error) !== null) {
    return true;
  }
  const parsed = graphqlResponseEnvelopeSchema.safeParse(error);
  if (!parsed.success) {
    return false;
  }
  return (
    parsed.data.errors?.some((e) => e.type === GRAPHQL_RATE_LIMITED_TYPE) ??
    false
  );
}

function isRepositorySelectionUnresolved(
  envelope: GraphqlResponseEnvelope
): boolean {
  const { data } = envelope;
  if (data === null || data === undefined) {
    return true;
  }
  const repository = data[GITHUB_GRAPHQL_REPOSITORY_SELECTION];
  return repository === null || repository === undefined;
}

function classifyRepositoryRootedGraphqlError(
  envelope: GraphqlResponseEnvelope
): GitHubBundledRepositoryAccessFailure | null {
  const { errors } = envelope;
  if (!errors) {
    return null;
  }
  for (const entry of errors) {
    const type = repositoryRootedErrorType(entry);
    if (type === GITHUB_GRAPHQL_NOT_FOUND_TYPE) {
      return { status: GitHubProviderResultStatus.ProviderRepoNotFound };
    }
    if (type === GITHUB_GRAPHQL_FORBIDDEN_TYPE) {
      return { status: GitHubProviderResultStatus.ProviderRepoForbidden };
    }
  }
  return null;
}

function repositoryRootedErrorType(
  entry: z.infer<typeof graphqlErrorEntrySchema>
): string | null {
  const { path, type } = entry;
  if (
    !Array.isArray(path) ||
    path.length !== 1 ||
    path[0] !== GITHUB_GRAPHQL_REPOSITORY_SELECTION
  ) {
    return null;
  }
  return type ?? null;
}

const GITHUB_GRAPHQL_REPOSITORY_SELECTION = "repository";
const GITHUB_GRAPHQL_NOT_FOUND_TYPE = "NOT_FOUND";
const GITHUB_GRAPHQL_FORBIDDEN_TYPE = "FORBIDDEN";
const GRAPHQL_RATE_LIMITED_TYPE = "RATE_LIMITED";

export type GitHubBundledRepositoryAccessFailure =
  | { status: typeof GitHubProviderResultStatus.ProviderRepoForbidden }
  | { status: typeof GitHubProviderResultStatus.ProviderRepoNotFound };

export function recoverPartialGraphqlEnvelope<T>(
  error: unknown,
  isData: (value: unknown) => value is T
): { data: T; errors: readonly unknown[] } | null {
  for (const candidate of partialGraphqlEnvelopeCandidates(error)) {
    if (candidate.errors.length > 0 && isData(candidate.data)) {
      return { data: candidate.data, errors: candidate.errors };
    }
  }
  return null;
}

export type PartialGraphqlEnvelope = {
  data: unknown;
  errors: readonly unknown[];
};

function partialGraphqlEnvelopeCandidates(
  error: unknown
): PartialGraphqlEnvelope[] {
  const responseData = (error as { response?: { data?: unknown } } | null)
    ?.response?.data;
  return [
    {
      data: (error as { data?: unknown } | null)?.data,
      errors: errorsOf(error),
    },
    { data: responseData, errors: errorsOf(responseData) },
    {
      data: (responseData as { data?: unknown } | null)?.data,
      errors: errorsOf(responseData),
    },
  ];
}

function errorsOf(value: unknown): readonly unknown[] {
  const errors = (value as { errors?: unknown } | null)?.errors;
  return Array.isArray(errors) ? errors : [];
}

export function graphqlErrorEntries(error: unknown): readonly unknown[] {
  return (
    partialGraphqlEnvelopeCandidates(error).find(
      (candidate) => candidate.errors.length > 0
    )?.errors ?? []
  );
}

export function graphqlErrorPaths(
  errors: readonly unknown[],
  limit: number
): string[] {
  const paths: string[] = [];
  for (const entry of errors) {
    if (paths.length >= limit) {
      break;
    }
    const path = (entry as { path?: unknown } | null)?.path;
    if (Array.isArray(path)) {
      paths.push(path.join("."));
    }
  }
  return paths;
}
