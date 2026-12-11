import { isRecord } from "@repo/lib/harness/type-guards";
import { FEATURE_FLAGS } from "../shared/feature-flags";
import { projectTranscriptPrepare } from "./desktop-browser-bridge-transcript";

export function selectReadOnlyDesktopApi(
  desktopApi: unknown
): Record<string, unknown> {
  const selected: Record<string, unknown> = {};
  for (const path of browserBridgeReadOnlyMethodPaths) {
    copyApiPath(desktopApi, selected, path.split("."));
  }
  for (const path of browserBridgeOptionalMethodPaths) {
    copyOptionalApiPath(desktopApi, selected, path.split("."));
  }
  copyCloudApiFetch(desktopApi, selected);
  copyOptionalApiPath(
    desktopApi,
    selected,
    ["prepareTranscript"],
    projectTranscriptPrepare
  );
  copyOptionalApiPath(
    desktopApi,
    selected,
    ["getDesktopFeatureFlags"],
    (read) => projectFeatureFlags(read, readAuthState(desktopApi))
  );
  copyApiValue(desktopApi, selected, ["macOSMajorVersion"]);
  copyApiValue(desktopApi, selected, ["platform"]);
  return selected;
}

function projectFeatureFlags(
  read: (...args: unknown[]) => unknown,
  readAuthState: () => Promise<unknown>
): () => Promise<unknown> {
  return async () => {
    const assignment = await read();
    if (!(isRecord(assignment) && typeof assignment.userId === "string")) {
      return assignment;
    }
    const auth = await readAuthState().catch(() => null);
    const accountId =
      isRecord(auth) && auth.status === "authenticated" ? auth.userId : null;
    return accountId !== null && assignment.userId === accountId
      ? assignment
      : { ...assignment, userId: "" };
  };
}

function readAuthState(desktopApi: unknown): () => Promise<unknown> {
  return async () => {
    const resolved = resolveApiValue(desktopApi, ["getDesktopAuthState"]);
    if (typeof resolved.value !== "function") {
      return null;
    }
    return await resolved.value.call(resolved.parent);
  };
}

export function resolveApiValue(
  value: unknown,
  path: string[]
): ResolvedApiValue {
  let current = value;
  let parent: unknown;
  for (const segment of path) {
    if (!(isRecord(current) && Object.hasOwn(current, segment))) {
      throw new Error("Desktop browser bridge API path is unavailable");
    }
    parent = current;
    current = current[segment];
  }
  return { parent, value: current };
}

function copyCloudApiFetch(
  source: unknown,
  target: Record<string, unknown>
): void {
  const resolved = resolveApiValue(source, ["cloudApiFetch"]);
  if (typeof resolved.value !== "function") {
    throw new Error("Desktop browser bridge cloud read API is missing");
  }
  const cloudApiFetch = resolved.value.bind(resolved.parent) as (
    request: Record<string, unknown>
  ) => Promise<unknown>;
  target.cloudApiFetch = (request: unknown) => {
    if (!(isRecord(request) && typeof request.path === "string")) {
      throw new Error("Desktop browser bridge cloud read is invalid");
    }
    const method =
      typeof request.method === "string" ? request.method.toUpperCase() : "GET";
    if (method !== "GET" || Object.hasOwn(request, "body")) {
      throw new Error("Desktop browser bridge permits cloud reads only");
    }
    if (isTranscriptCloudPath(request.path)) {
      throw new Error("Desktop browser bridge does not relay transcript reads");
    }
    return cloudApiFetch({ ...request, method });
  };
}

function isTranscriptCloudPath(path: string): boolean {
  let pathname: string;
  try {
    pathname = new URL(path, BRIDGE_PATH_RESOLUTION_ORIGIN).pathname;
  } catch {
    return false;
  }
  return TRANSCRIPT_CLOUD_PATH_PATTERN.test(pathname);
}

function copyApiPath(
  source: unknown,
  target: Record<string, unknown>,
  path: string[]
): void {
  const resolved = resolveApiValue(source, path);
  if (typeof resolved.value !== "function") {
    throw new Error(
      `Desktop browser bridge read API is missing: ${path.join(".")}`
    );
  }
  assignApiValue(
    target,
    path,
    projectApiMethod(path, resolved.value.bind(resolved.parent))
  );
}

function copyOptionalApiPath(
  source: unknown,
  target: Record<string, unknown>,
  path: string[],
  project: (method: (...args: unknown[]) => unknown) => unknown = (method) =>
    projectApiMethod(path, method)
): void {
  let resolved: ResolvedApiValue;
  try {
    resolved = resolveApiValue(source, path);
  } catch {
    return;
  }
  if (typeof resolved.value !== "function") {
    return;
  }
  assignApiValue(target, path, project(resolved.value.bind(resolved.parent)));
}

function copyApiValue(
  source: unknown,
  target: Record<string, unknown>,
  path: string[]
): void {
  const resolved = resolveApiValue(source, path);
  assignApiValue(target, path, resolved.value);
}

function assignApiValue(
  target: Record<string, unknown>,
  path: string[],
  value: unknown
): void {
  let current = target;
  for (const segment of path.slice(0, -1)) {
    const child = current[segment];
    if (isRecord(child)) {
      current = child;
      continue;
    }
    const next: Record<string, unknown> = {};
    current[segment] = next;
    current = next;
  }
  const leaf = path.at(-1);
  if (!leaf) {
    throw new Error("Desktop browser bridge API path is empty");
  }
  current[leaf] = value;
}

function projectApiMethod(
  path: string[],
  method: (...args: unknown[]) => unknown
): (...args: unknown[]) => unknown {
  const project = browserBridgeRecordProjections.get(path.join("."));
  if (!project) {
    return method;
  }
  return async (...args: unknown[]) => project(await method(...args));
}

function projectSettings(value: unknown): Record<string, unknown> | null {
  const settings = projectRecord(value, BROWSER_BRIDGE_SETTINGS_KEYS);
  if (settings === null || !Array.isArray(settings.savedConfigs)) {
    return settings;
  }
  settings.savedConfigs = settings.savedConfigs.map(
    (config) => projectRecord(config, BROWSER_BRIDGE_SAVED_CONFIG_KEYS) ?? {}
  );
  return settings;
}

function projectRecord(
  value: unknown,
  allowedKeys: ReadonlySet<string>
): Record<string, unknown> | null {
  if (!isRecord(value)) {
    return null;
  }
  const projected: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    if (allowedKeys.has(key)) {
      projected[key] = value[key];
    }
  }
  return projected;
}

const browserBridgeReadOnlyMethodPaths = [
  "agentSessionsApi.analytics",
  "agentSessionsApi.detail",
  "agentSessionsApi.list",
  "agentSessionsApi.listGroups",
  "agentSessionsApi.listPage",
  "agentSessionsApi.pageData",
  "agentSessionsApi.usage",
  "branchesApi.analytics",
  "branchesApi.detail",
  "branchesApi.list",
  "branchesApi.trace",
  "branchesApi.usage",
  "db.getAgentHierarchy",
  "db.getAgents",
  "db.getAnalytics",
  "db.getDashboardSummary",
  "db.getEventCountByType",
  "db.getEventFeed",
  "db.getEvents",
  "db.getEventsWithSession",
  "db.getInsights",
  "db.getKanbanPages",
  "db.getPrList",
  "db.getPrSessions",
  "db.getPrStats",
  "db.getSession",
  "db.getSessionDetails",
  "db.getSessions",
  "db.getSessionsPage",
  "db.getSessionsWithDetails",
  "db.getTokenAnalytics",
  "getAllFlags",
  "getDesktopAuthState",
  "getDesktopIdentity",
  "getGitHubIntegrationStatus",
  "getRuntimeStatus",
  "getSettings",
  "getSyncConsentRecord",
  "onDbChanged",
  "onDesktopAuthStateChanged",
  "onFlagsChanged",
] as const;
const browserBridgeOptionalMethodPaths = [
  "agentSessionsApi.eventsPage",
  "agentSessionsApi.invocationTree",
  "cancelTranscriptPrepare",
  "onSyncConsentRecordChanged",
  "getE2eSeededFeatureFlags",
] as const;
const TRANSCRIPT_CLOUD_PATH_PATTERN =
  /^\/agent-sessions\/[^/]+\/transcript\/?$/;
const BRIDGE_PATH_RESOLUTION_ORIGIN = "http://desktop-browser-bridge.invalid";

const BROWSER_BRIDGE_RUNTIME_STATUS_KEYS: ReadonlySet<string> = new Set([
  "agentMonitor",
  "cloudReadReadiness",
  "cloudStatus",
  "cloudSync",
  "connectionSecurity",
  "fileAccessBlocks",
  "gatewayHealthy",
  "ingest",
  "isPackaged",
  "maintenance",
  "port",
  "serverAlive",
]);

const BROWSER_BRIDGE_SETTINGS_KEYS: ReadonlySet<string> = new Set([
  "activeConfigId",
  "apiOrigin",
  "inviteSpotlightAnsweredOrganizationIds",
  "sandboxBaseDirectory",
  "savedConfigs",
  "webAppOrigin",
  ...FEATURE_FLAGS.map((flag) => flag.key),
]);

const BROWSER_BRIDGE_SAVED_CONFIG_KEYS: ReadonlySet<string> = new Set([
  "apiOrigin",
  "hasCloudApiKey",
  "id",
  "name",
  "sandboxBaseDirectory",
  "webAppOrigin",
]);

const browserBridgeRecordProjections = new Map<
  string,
  (value: unknown) => unknown
>([
  [
    "getRuntimeStatus",
    (value) => projectRecord(value, BROWSER_BRIDGE_RUNTIME_STATUS_KEYS),
  ],
  ["getSettings", projectSettings],
]);

type ResolvedApiValue = { parent: unknown; value: unknown };
