import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { expect, type Page } from "@playwright/test";
import type { AgentComponentInvocationSessionTreePage } from "@repo/api/src/types/agent-component-invocation-session-tree";
import type {
  AgentSessionDetail,
  AgentSessionsPageData,
} from "@repo/api/src/types/agent-session";

import {
  type AgentSessionListResponse,
  AgentSessionViewerScope,
} from "@repo/api/src/types/agent-session.ts";
import type { DesktopFeatureFlagAssignment } from "@repo/api/src/types/desktop-feature-flags";
import {
  SESSION_ID,
  sessionDetailFixture,
} from "../../../../../e2e/helpers/session-detail-fixtures";
import { DesktopAuthStatus } from "../../../src/shared/contracts.js";
import type { SharedAgentSessionsListRequest } from "../../../src/shared/shared-agent-sessions-contract.js";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  type AuthenticatedCloudRequest,
  closeServer,
  rejectNotFound,
  rejectUnauthorized,
  routeDesktopSessionRefresh,
  writeApiResult,
} from "./branch-details-authenticated-cloud";
import { seedDesktopFeatureFlags, seedDesktopSettings } from "./desktop-app";
import { routeUnmodeledComputeTargetRegister } from "./fake-compute-target-register";

export const CLOUD_SESSION_DETAIL_ID = SESSION_ID;

export type AuthenticatedSessionDetailCloudServer = {
  close: () => Promise<void>;
  origin: string;
  requests: AuthenticatedCloudRequest[];
};

export type AuthenticatedSessionDetailCloudServerOptions = {
  detailOverrides?: Partial<AgentSessionDetail>;

  invocationTree?: AgentComponentInvocationSessionTreePage;

  extraRoutes?: (request: IncomingMessage, response: ServerResponse) => boolean;
};

export async function startAuthenticatedSessionDetailCloudServer(
  options: AuthenticatedSessionDetailCloudServerOptions = {}
): Promise<AuthenticatedSessionDetailCloudServer> {
  const requests: AuthenticatedCloudRequest[] = [];
  const server = createServer((request, response) => {
    const requestUrl = URL.parse(`${REQUEST_ORIGIN}${request.url ?? "/"}`);
    if (!requestUrl) {
      rejectNotFound(response);
      return;
    }
    requests.push({
      authorization: request.headers.authorization ?? null,
      method: request.method ?? "GET",
      pathname: requestUrl.pathname,
      search: requestUrl.search,
    });
    routeSessionDetailRequest(request, requestUrl.pathname, response, options);
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    await closeServer(server);
    throw new Error("The session-detail cloud stand-in did not bind.");
  }
  return {
    origin: `http://127.0.0.1:${address.port}`,
    requests,
    close: () => closeServer(server),
  };
}

export function seedCloudSessionDetailProfile(
  userDataDir: string,
  apiOrigin: string,
  featureFlags: Record<string, boolean> = {}
): void {
  seedDesktopSettings(userDataDir, {
    activeConfigId: CLOUD_SESSION_DETAIL_PROFILE_ID,
    apiOrigin,
    cloudConnectionEnabled: true,
    savedConfigs: [
      {
        apiOrigin,
        gatewayId: AUTHENTICATED_GATEWAY_ID,
        id: CLOUD_SESSION_DETAIL_PROFILE_ID,
        name: "Desktop cloud session-detail E2E",
        webAppOrigin: "http://127.0.0.1:3000",
      },
    ],
  });
  seedDesktopFeatureFlags(userDataDir, featureFlags);
}

export function isAuthenticatedCloudSessionDetailRead(
  request: Pick<
    AuthenticatedCloudRequest,
    "authorization" | "method" | "pathname"
  >
): boolean {
  return (
    request.method === "GET" &&
    request.pathname === sessionDetailPath() &&
    request.authorization === `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  );
}

function routeSessionDetailRequest(
  request: IncomingMessage,
  pathname: string,
  response: ServerResponse,
  options: AuthenticatedSessionDetailCloudServerOptions
): void {
  if (
    routeDesktopSessionRefresh(request, response) ||
    routeUnmodeledComputeTargetRegister(request, response)
  ) {
    return;
  }
  if (options.extraRoutes?.(request, response)) {
    return;
  }
  if (request.method !== "GET") {
    rejectNotFound(response);
    return;
  }
  if (
    pathname.startsWith("/agent-sessions") &&
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return;
  }
  if (pathname === sessionDetailPath()) {
    writeApiResult(response, {
      ...sessionDetailFixture(),
      ...options.detailOverrides,
    });
    return;
  }
  if (pathname === `${sessionDetailPath()}/trace-comments`) {
    writeApiResult(response, []);
    return;
  }
  if (
    pathname === `${sessionDetailPath()}/invocation-tree` &&
    options.invocationTree !== undefined
  ) {
    writeApiResult(response, options.invocationTree);
    return;
  }
  if (pathname === "/agent-sessions") {
    writeApiResult(response, emptyListFixture());
    return;
  }
  if (pathname === "/compute-targets/has-connected-agent") {
    writeApiResult(response, { hasConnectedAgent: true });
    return;
  }
  rejectNotFound(response);
}

function emptyListFixture(): AgentSessionListResponse {
  return {
    items: [],
    total: 0,
    viewerScope: AgentSessionViewerScope.Organization,
  };
}

function sessionDetailPath(): string {
  return `/agent-sessions/${CLOUD_SESSION_DETAIL_ID}`;
}

const REQUEST_ORIGIN = "http://127.0.0.1";

const CLOUD_SESSION_DETAIL_PROFILE_ID = "cloud-session-detail-e2e-profile";

/**
 * Fails the cloud Sessions list read, so a Desktop profile renders its seeded
 * local sessions through the cloud-first fallback (PRD-728 / ISS-9608).
 */
export function failSessionsList(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const requestUrl = URL.parse(`http://127.0.0.1${request.url ?? "/"}`);
  if (request.method !== "GET" || requestUrl?.pathname !== "/agent-sessions") {
    return false;
  }
  response.statusCode = 503;
  response.setHeader("content-type", "application/json");
  response.end(JSON.stringify({ error: "cloud list unavailable" }));
  return true;
}

/**
 * The launched app is signed in, its PostHog assignment has resolved, and the
 * local Sessions read serves every seeded id, so a Sessions panel opened next
 * renders the seeded rows through the cloud-first fallback (PRD-728 / ISS-9608).
 */
export async function waitForLocalSessionsFallbackReady(
  page: Page,
  sessionIds: readonly string[]
): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.desktopApi.getDesktopAuthState()))
    .toMatchObject({
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      status: DesktopAuthStatus.Authenticated,
      userId: AUTHENTICATED_USER_ID,
    });
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const globalScope: object = window;
        const api: SessionsFallbackBridgeProbe = Reflect.get(
          globalScope,
          "desktopApi"
        );
        const readAssignment = api.getE2eSeededFeatureFlags;
        if (!readAssignment) {
          return false;
        }
        const assignment = await readAssignment();
        return assignment?.resolved === true;
      })
    )
    .toBe(true);
  await expect
    .poll(() =>
      page.evaluate(async (ids) => {
        const globalScope: object = window;
        const api: SessionsFallbackBridgeProbe = Reflect.get(
          globalScope,
          "desktopApi"
        );
        const pageData = await api.agentSessionsApi.pageData({
          limit: 25,
          offset: 0,
          quality: "all",
        });
        return ids.every((id) =>
          pageData.list.items.some((session) => session.id === id)
        );
      }, sessionIds)
    )
    .toBe(true);
}

type SessionsFallbackBridgeProbe = {
  agentSessionsApi: {
    pageData: (
      request?: SharedAgentSessionsListRequest
    ) => Promise<AgentSessionsPageData>;
  };
  getE2eSeededFeatureFlags?: () => Promise<DesktopFeatureFlagAssignment | null>;
};
