import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes";
import { FEATURE_FLAG_OVERRIDES_HEADER } from "@repo/api/src/types/feature-flag-overrides";
import { GRID_PREFERENCE_ROUTE } from "@repo/api/src/types/grid-preferences";
import { ORG_IDENTITY_HEADER } from "@repo/api/src/types/headers";
import { GUIDED_ONBOARDING_TRANSITION_PATH } from "@repo/api/src/types/onboarding-guided";
import { PENSERO_INTEGRATION_PATH } from "@repo/api/src/types/pensero-integration";
import { TagEntityType } from "@repo/api/src/types/tag";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { z } from "zod";
import {
  CLOUD_API_FETCH_CHANNEL,
  CLOUD_API_FETCH_MAX_TIMEOUT_MS,
  CloudApiFetchErrorReason,
  type CloudApiFetchRequest,
  type CloudApiFetchResult,
} from "../../shared/cloud-api-fetch-contract.js";
import {
  type DesktopAccountAdmission,
  isSameDesktopAccountAdmission,
} from "../session/desktop-account-admission.js";
import { applyDesktopClientAttribution } from "../util/desktop-client-attribution-provider.js";
import {
  TRACE_COMMENT_RETRY_SYNC_ROUTE,
  UNIFIED_COMMENT_WRITE_ROUTES,
} from "./cloud-api-fetch-comment-routes.js";
import { buildDocumentWriteRoutes } from "./cloud-api-fetch-document-routes.js";
import { executeAdmittedCloudApiFetch } from "./cloud-api-fetch-execution.js";
import { buildInboxWriteRoutes } from "./cloud-api-fetch-inbox-routes.js";
import { buildProjectWriteRoutes } from "./cloud-api-fetch-project-routes.js";
import { buildTeamWriteRoutes } from "./cloud-api-fetch-team-routes.js";
import {
  admitsArtifactEntityTagAttachBody,
  admitsArtifactEntityTagDetachSurface,
  admitsArtifactPatchBody,
} from "./cloud-api-fetch-write-body-schemas.js";
import { rewriteDocumentAssetResponse } from "./document-asset-proxy.js";

const FORWARDED_REQUEST_HEADERS = new Set([
  "content-type",
  "accept",
  FEATURE_FLAG_OVERRIDES_HEADER.toLowerCase(),
]);

const ALLOWED_METHODS = new Set(["GET", "POST", "PATCH", "PUT", "DELETE"]);

const NON_GET_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);

const SEGMENT = "[^/]+";

const UUID_SEGMENT =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

const DOCUMENT_WRITE_ROUTES = buildDocumentWriteRoutes(UUID_SEGMENT);

const SINGLE_ARTIFACT_PRIORITY_PATCH_PATTERN = new RegExp(
  `^/(?:agent-sessions|branches)/${UUID_SEGMENT}$`
);

const SINGLE_SESSION_PATCH_PATTERN = new RegExp(
  `^/agent-sessions/${UUID_SEGMENT}$`
);

const CUSTOM_FIELD_VALUE_WRITE_PATTERN = new RegExp(
  `^/(?:agent-sessions|branches)/${UUID_SEGMENT}/custom-field-values/${UUID_SEGMENT}$`
);

const GRID_PREFERENCE_ROUTE_PATTERN = new RegExp(`^${GRID_PREFERENCE_ROUTE}$`);

const API_KEYS_ORG_ROUTE_PATTERN = /^\/settings\/api-keys\/org$/;
const API_KEYS_USER_ROUTE_PATTERN = /^\/settings\/api-keys\/user$/;
const PENSERO_ROUTE_PATTERN = new RegExp(`^${PENSERO_INTEGRATION_PATH}$`);

const GUIDED_ONBOARDING_TRANSITION_PATTERN = new RegExp(
  `^${GUIDED_ONBOARDING_TRANSITION_PATH}$`
);

const BATCH_MUTATION_ROUTE_PATTERNS = Object.values(BatchMutationRoute).map(
  (route) => new RegExp(`^${route}${route.endsWith("/v2") ? "" : "(?:/v2)?"}$`)
);

const ENTITY_TAG_WRITE_PATTERN = /^\/entity-tags$/;

const TEAM_WRITE_ROUTES = buildTeamWriteRoutes(UUID_SEGMENT);
const PROJECT_WRITE_ROUTES = buildProjectWriteRoutes(UUID_SEGMENT);
const INBOX_WRITE_ROUTES = buildInboxWriteRoutes(UUID_SEGMENT, SEGMENT);

const NON_GET_ALLOWLIST: Record<string, RegExp[]> = {
  POST: [
    ...DOCUMENT_WRITE_ROUTES.POST,
    ...TEAM_WRITE_ROUTES.POST,
    ...PROJECT_WRITE_ROUTES.POST,
    /^\/organizations\/invitations$/,
    GUIDED_ONBOARDING_TRANSITION_PATTERN,
    GRID_PREFERENCE_ROUTE_PATTERN,
    ...BATCH_MUTATION_ROUTE_PATTERNS,
    /^\/documents\/costs$/,
    /^\/artifacts\/related-sessions$/,
    /^\/documents$/,
    /^\/artifact-links$/,
    new RegExp(`^/artifacts/${UUID_SEGMENT}/favorite$`),
    /^\/entity-tags$/,
    /^\/tags$/,
    new RegExp(`^/(?:agent-sessions|branches)/${SEGMENT}/trace-comments$`),
    new RegExp(
      `^/(?:agent-sessions|branches)/${SEGMENT}/trace-comments/${SEGMENT}/replies$`
    ),
    TRACE_COMMENT_RETRY_SYNC_ROUTE,
    ...UNIFIED_COMMENT_WRITE_ROUTES.POST,
    ENTITY_TAG_WRITE_PATTERN,
    new RegExp(`^/agent-components/${SEGMENT}/versions$`),
  ],
  PATCH: [
    new RegExp(
      `^/(?:agent-sessions|branches)/${SEGMENT}/trace-comments/${SEGMENT}$`
    ),
    SINGLE_ARTIFACT_PRIORITY_PATCH_PATTERN,
    ...UNIFIED_COMMENT_WRITE_ROUTES.PATCH,
    ...INBOX_WRITE_ROUTES.PATCH,
  ],
  PUT: [
    ...DOCUMENT_WRITE_ROUTES.PUT,
    ...TEAM_WRITE_ROUTES.PUT,
    ...PROJECT_WRITE_ROUTES.PUT,
    API_KEYS_ORG_ROUTE_PATTERN,
    API_KEYS_USER_ROUTE_PATTERN,
    PENSERO_ROUTE_PATTERN,
    CUSTOM_FIELD_VALUE_WRITE_PATTERN,
    ...UNIFIED_COMMENT_WRITE_ROUTES.PUT,
    ...INBOX_WRITE_ROUTES.PUT,
  ],
  DELETE: [
    ...DOCUMENT_WRITE_ROUTES.DELETE,
    ...TEAM_WRITE_ROUTES.DELETE,
    ...PROJECT_WRITE_ROUTES.DELETE,
    new RegExp(`^/artifacts/${UUID_SEGMENT}/favorite$`),
    /^\/entity-tags$/,
    CUSTOM_FIELD_VALUE_WRITE_PATTERN,
    ENTITY_TAG_WRITE_PATTERN,
    GRID_PREFERENCE_ROUTE_PATTERN,
    new RegExp(
      `^/(?:agent-sessions|branches)/${SEGMENT}/trace-comments/${SEGMENT}$`
    ),
    ...UNIFIED_COMMENT_WRITE_ROUTES.DELETE,
    ...INBOX_WRITE_ROUTES.DELETE,
    new RegExp(`^/settings/browser-sessions/${SEGMENT}$`),
    API_KEYS_ORG_ROUTE_PATTERN,
    API_KEYS_USER_ROUTE_PATTERN,
    PENSERO_ROUTE_PATTERN,
  ],
};

function isAllowedNonGet(method: string, pathname: string): boolean {
  if (method !== "POST" && batchMutationPaths.has(pathname)) {
    return false;
  }
  const patterns = NON_GET_ALLOWLIST[method];
  if (!patterns) {
    return false;
  }
  return patterns.some((pattern) => pattern.test(pathname));
}

export const DEFAULT_TIMEOUT_MS = 60_000;

export function resolveRequestTimeoutMs(
  requestTimeoutMs: number | undefined,
  depsTimeoutMs: number | undefined,
  isNonGet: boolean
): number {
  const mainOwnedBound = depsTimeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (requestTimeoutMs === undefined) {
    return mainOwnedBound;
  }
  const requested = Math.max(1, Math.trunc(requestTimeoutMs));
  if (isNonGet) {
    return Math.min(requested, mainOwnedBound);
  }
  return Math.min(requested, CLOUD_API_FETCH_MAX_TIMEOUT_MS);
}

const cloudApiFetchRequestShape = {
  path: z.string().startsWith("/"),
  method: z.string().optional(),
  headers: z.record(z.string(), z.string()).optional(),
  body: z.string().optional(),
  timeoutMs: z.number().positive().optional().catch(undefined),
} satisfies Record<keyof CloudApiFetchRequest, z.ZodTypeAny>;

const cloudApiFetchRequestSchema: z.ZodType<CloudApiFetchRequest> = z
  .object(cloudApiFetchRequestShape)
  .strict();

export type CloudApiFetchDeps = {
  isTrustedSender: (sender: WebContents) => boolean;
  getAccessToken: () => Promise<string | null>;
  getAccountAdmission?: () => DesktopAccountAdmission | null;
  getIdentity: () => { userId: string; organizationId: string } | null;
  onUnauthorized?: (rejectedToken: string) => void;
  resolveApiOrigin: () => string;
  timeoutMs?: number;
  fetchImpl?: (url: URL, init: RequestInit) => Promise<Response>;
};

type IpcMainLike = {
  handle: (
    channel: typeof CLOUD_API_FETCH_CHANNEL,
    listener: (
      event: IpcMainInvokeEvent,
      request: unknown
    ) => Promise<CloudApiFetchResult>
  ) => void;
};

function networkError(
  message: string,
  reason?: CloudApiFetchErrorReason
): CloudApiFetchResult {
  return { kind: "network-error", message, ...(reason ? { reason } : {}) };
}

const UNAUTHORIZED_STATUS = 401;

function signedOutResponse(): CloudApiFetchResult {
  return {
    kind: "response",
    status: UNAUTHORIZED_STATUS,
    statusText: "Unauthorized",
    headers: [["content-type", "application/json"]],
    bodyText: JSON.stringify({
      success: false,
      error: "Desktop is not signed in.",
    }),
  };
}

function resolveTargetUrl(
  deps: CloudApiFetchDeps,
  path: string
): URL | { error: CloudApiFetchResult } {
  let origin: string;
  try {
    origin = deps.resolveApiOrigin();
  } catch (error) {
    return {
      error: networkError(
        `cloud-api-fetch: API origin is not configured (${
          error instanceof Error ? error.message : String(error)
        })`
      ),
    };
  }

  let url: URL;
  try {
    url = new URL(path, origin);
  } catch {
    return {
      error: networkError("cloud-api-fetch: request path is not a valid URL"),
    };
  }
  if (url.origin !== new URL(origin).origin) {
    return {
      error: networkError(
        "cloud-api-fetch: request path escapes the configured API origin"
      ),
    };
  }
  return url;
}

function buildUpstreamHeaders(
  request: CloudApiFetchRequest,
  token: string,
  identity: { organizationId: string } | null
): Headers {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers ?? {})) {
    if (FORWARDED_REQUEST_HEADERS.has(name.toLowerCase())) {
      headers.set(name, value);
    }
  }
  headers.set("Authorization", `Bearer ${token}`);
  if (identity) {
    headers.set(ORG_IDENTITY_HEADER, identity.organizationId);
  }
  return applyDesktopClientAttribution(headers);
}

const CLOUD_API_ADMISSION_SUPERSEDED = Symbol("cloud-api-admission-superseded");

async function executeCloudApiFetch(
  deps: CloudApiFetchDeps,
  rawRequest: unknown
): Promise<CloudApiFetchResult> {
  try {
    return await executeCloudApiFetchForAdmission(deps, rawRequest);
  } catch (error) {
    if (error === CLOUD_API_ADMISSION_SUPERSEDED) {
      return signedOutResponse();
    }
    throw error;
  }
}

async function executeCloudApiFetchForAdmission(
  deps: CloudApiFetchDeps,
  rawRequest: unknown
): Promise<CloudApiFetchResult> {
  const parsed = cloudApiFetchRequestSchema.safeParse(rawRequest);
  if (!parsed.success) {
    return networkError(
      "cloud-api-fetch: malformed request (expected an origin-relative path)"
    );
  }
  const request = parsed.data;
  const method = (request.method ?? "GET").toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return networkError(`cloud-api-fetch: method ${method} is not allowed`);
  }
  const isNonGet = NON_GET_METHODS.has(method);
  if (request.body !== undefined && !isNonGet) {
    return networkError(
      `cloud-api-fetch: request bodies are not supported for ${method}`
    );
  }

  const accountAdmission = deps.getAccountAdmission?.() ?? null;
  assertCloudApiAdmissionCurrent(deps, accountAdmission);
  const token = await deps.getAccessToken();
  if (!token) {
    return signedOutResponse();
  }
  assertCloudApiAdmissionCurrent(deps, accountAdmission);

  const resolved = resolveTargetUrl(deps, request.path);
  if (resolved instanceof URL === false) {
    return resolved.error;
  }
  const url = resolved;
  assertCloudApiAdmissionCurrent(deps, accountAdmission);

  if (isNonGet && !isAllowedNonGet(method, url.pathname)) {
    return networkError(
      `cloud-api-fetch: ${method} ${url.pathname} is not an allowlisted write endpoint`
    );
  }
  const bodyRefusal = refusedArtifactPatchBody(
    method,
    url.pathname,
    request.body
  );
  if (bodyRefusal) {
    return bodyRefusal;
  }
  const entityTagRefusal = refusedEntityTagWrite(method, url, request.body);
  if (entityTagRefusal) {
    return entityTagRefusal;
  }

  return executeAdmittedCloudApiFetch(
    {
      fetchImpl: deps.fetchImpl,
      getIdentity: deps.getIdentity,
      onUnauthorized: deps.onUnauthorized,
      assertAdmissionCurrent: (captured) =>
        assertCloudApiAdmissionCurrent(deps, captured),
      buildUpstreamHeaders,
      resolveTimeoutMs: (requested, requestIsNonGet) =>
        resolveRequestTimeoutMs(requested, deps.timeoutMs, requestIsNonGet),
      rewriteDocumentAssets: (captured, responseOk, pathname, bodyText) =>
        rewriteAdmittedDocumentAssets(
          deps,
          captured,
          responseOk,
          pathname,
          bodyText
        ),
      transportError,
    },
    { request, method, isNonGet, accountAdmission, token, url }
  );
}

function assertCloudApiAdmissionCurrent(
  deps: CloudApiFetchDeps,
  captured: DesktopAccountAdmission | null
): void {
  if (
    deps.getAccountAdmission &&
    !isSameDesktopAccountAdmission(captured, deps.getAccountAdmission())
  ) {
    throw CLOUD_API_ADMISSION_SUPERSEDED;
  }
}

export function registerCloudApiFetchIpcHandler(
  ipcMain: IpcMainLike,
  deps: CloudApiFetchDeps
): void {
  ipcMain.handle(
    CLOUD_API_FETCH_CHANNEL,
    (event, request): Promise<CloudApiFetchResult> => {
      if (!deps.isTrustedSender(event.sender)) {
        throw new Error("untrusted sender");
      }
      return executeCloudApiFetch(deps, request);
    }
  );
}

function refusedArtifactPatchBody(
  method: string,
  pathname: string,
  body: string | undefined
): CloudApiFetchResult | undefined {
  if (
    method !== "PATCH" ||
    !SINGLE_ARTIFACT_PRIORITY_PATCH_PATTERN.test(pathname)
  ) {
    return undefined;
  }
  const onSessionPath = SINGLE_SESSION_PATCH_PATTERN.test(pathname);
  const admitted = admitsArtifactPatchBody(body, onSessionPath);
  if (!admitted) {
    return networkError(
      `cloud-api-fetch: PATCH ${pathname} admits a priority, rename or project body and nothing else`
    );
  }
  return undefined;
}

function refusedEntityTagWrite(
  method: string,
  url: URL,
  body: string | undefined
): CloudApiFetchResult | undefined {
  if (!ENTITY_TAG_WRITE_PATTERN.test(url.pathname)) {
    return undefined;
  }
  if (admitsArtifactEntityTagWrite(method, url, body)) {
    return undefined;
  }
  return networkError(
    `cloud-api-fetch: ${method} ${url.pathname} admits entityType ${TagEntityType.Artifact} and nothing else`
  );
}

function admitsArtifactEntityTagWrite(
  method: string,
  url: URL,
  body: string | undefined
): boolean {
  if (method === "POST") {
    return admitsArtifactEntityTagAttachBody(body);
  }
  if (method === "DELETE") {
    return (
      url.searchParams.get("entityType") === TagEntityType.Artifact &&
      admitsArtifactEntityTagDetachSurface(url.searchParams.get("surface"))
    );
  }
  return false;
}

const TIMEOUT_ABORT_ERROR_NAME = "TimeoutError";

function transportError(
  error: unknown,
  fallbackMessage: string
): CloudApiFetchResult {
  return networkError(
    error instanceof Error ? error.message : fallbackMessage,
    isTimeoutAbort(error) ? CloudApiFetchErrorReason.Timeout : undefined
  );
}

function isTimeoutAbort(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  if (error.name === TIMEOUT_ABORT_ERROR_NAME) {
    return true;
  }
  const { cause } = error;
  return cause instanceof Error && cause.name === TIMEOUT_ABORT_ERROR_NAME;
}

function rewriteAdmittedDocumentAssets(
  deps: CloudApiFetchDeps,
  admission: DesktopAccountAdmission | null,
  successful: boolean,
  pathname: string,
  bodyText: string
): string {
  const getAdmission = deps.getAccountAdmission;
  if (successful && admission && getAdmission) {
    return rewriteDocumentAssetResponse(pathname, bodyText, () =>
      isSameDesktopAccountAdmission(admission, getAdmission())
    );
  }
  return bodyText;
}

const batchMutationPaths = new Set<string>(Object.values(BatchMutationRoute));
