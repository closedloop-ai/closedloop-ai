import type { IncomingMessage, ServerResponse } from "node:http";
import {
  BROWSER_SESSION_PAGE_LIMIT_DEFAULT,
  BROWSER_SESSION_PAGE_LIMIT_MAX,
  type BrowserSessionListResponse,
} from "@repo/api/src/types/browser-session.ts";
import type { DesktopIdentity } from "@repo/api/src/types/desktop-identity.ts";
import {
  SettingsActorRole,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role.ts";
import { projectSettingsViewModel } from "@repo/api/src/types/settings-view-model.ts";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectUnauthorized,
  writeApiResult,
} from "./branch-details-authenticated-cloud";

const DESKTOP_IDENTITY_EMAIL = "desktop-e2e@example.test";
const DESKTOP_ORGANIZATION_NAME = "Desktop E2E Org";

const CONNECTED_DEVICES_PATHS = new Set([
  "/compute-targets",
  "/desktop/identity",
  "/settings/browser-sessions",
  "/settings/view-model",
]);

export function routeConnectedDevicesRequest(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
  if (!CONNECTED_DEVICES_PATHS.has(requestUrl.pathname)) {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  if (request.method !== "GET") {
    return false;
  }
  if (requestUrl.pathname === "/desktop/identity") {
    writeApiResult(response, desktopIdentity());
    return true;
  }
  if (requestUrl.pathname === "/settings/view-model") {
    writeApiResult(response, memberSettingsViewModel());
    return true;
  }
  if (requestUrl.pathname === "/settings/browser-sessions") {
    writeApiResult(response, browserSessionsResponse(requestUrl));
    return true;
  }
  writeApiResult(response, []);
  return true;
}

export function memberSettingsViewModel() {
  return projectSettingsViewModel({
    resolution: {
      role: SettingsActorRole.Member,
      status: SettingsActorRoleStatus.Resolved,
    },
    staleSessionRole: false,
  });
}

function desktopIdentity(): DesktopIdentity {
  return {
    email: DESKTOP_IDENTITY_EMAIL,
    firstName: "Desktop",
    lastName: "User",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationName: DESKTOP_ORGANIZATION_NAME,
    organizationSlug: "desktop-e2e",
    userId: AUTHENTICATED_USER_ID,
  };
}

function browserSessionsResponse(requestUrl: URL): BrowserSessionListResponse {
  return {
    currentSessionKnown: false,
    limit: clampPageLimit(requestUrl.searchParams.get("limit")),
    offset: clampPageOffset(requestUrl.searchParams.get("offset")),
    sessions: [],
    totalCount: 0,
  };
}

function clampPageLimit(raw: string | null): number {
  const requested = Number(raw);
  if (!Number.isInteger(requested)) {
    return BROWSER_SESSION_PAGE_LIMIT_DEFAULT;
  }
  return Math.min(Math.max(requested, 1), BROWSER_SESSION_PAGE_LIMIT_MAX);
}

function clampPageOffset(raw: string | null): number {
  const requested = Number(raw);
  if (!Number.isInteger(requested)) {
    return 0;
  }
  return Math.max(requested, 0);
}
