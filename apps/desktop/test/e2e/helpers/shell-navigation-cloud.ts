import type { IncomingMessage, ServerResponse } from "node:http";
import { createServer, type Server } from "node:http";
import type { Page } from "@playwright/test";
import type { DesktopSessionRecord } from "../../../src/main/session/desktop-session-store.js";
import { launchAuthenticatedDesktopApp } from "./authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  rejectNotFound,
  rejectUnauthorized,
  routeDesktopSessionRefresh,
  seedAuthenticatedDesktopSession,
  writeApiResult,
} from "./branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./desktop-app";
import { routeUnmodeledComputeTargetRegister } from "./fake-compute-target-register";

const GRANTED_DESTINATION_STATUS = "ready";

const LEADING_HASH = /^#/;

export type NavigationCloudServer = {
  readonly origin: string;
  readonly server: Server;
};

export type ShellSidebarLaunch = {
  readonly apiOrigin: string;
  readonly flags: Record<string, boolean>;
  readonly profileId: string;
  readonly profileName: string;
  readonly userDataDir: string;
  readonly sameProcessSessionSeed?: DesktopSessionRecord;
};

export async function currentHashRoute(page: Page): Promise<string> {
  const hash = await page.evaluate(() => globalThis.location.hash);
  return hash.replace(LEADING_HASH, "").split("?")[0];
}

export async function seedShellSidebarSession(
  userDataDir: string
): Promise<void> {
  const seedLaunch = await launchAuthenticatedDesktopApp({ userDataDir });
  try {
    await seedAuthenticatedDesktopSession(seedLaunch.app, userDataDir);
  } finally {
    await seedLaunch.cleanup();
  }
}

export async function launchShellSidebarApp({
  apiOrigin,
  flags,
  profileId,
  profileName,
  sameProcessSessionSeed,
  userDataDir,
}: ShellSidebarLaunch) {
  return await launchAuthenticatedDesktopApp({
    sameProcessSessionSeed,
    env: { CL_AUTH_API_ORIGIN: apiOrigin },
    beforeLaunch: (launchUserDataDir) => {
      seedDesktopSettings(launchUserDataDir, {
        activeConfigId: profileId,
        apiOrigin,
        cloudConnectionEnabled: true,
        savedConfigs: [
          {
            apiOrigin,
            gatewayId: AUTHENTICATED_GATEWAY_ID,
            id: profileId,
            name: profileName,
            webAppOrigin: "http://127.0.0.1:3000",
          },
        ],
      });
      seedDesktopFeatureFlags(launchUserDataDir, flags);
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    userDataDir,
  });
}

export async function startNavigationCloudServer(
  options: {
    extraRoutes?: (
      request: IncomingMessage,
      response: ServerResponse
    ) => boolean;
    staffIdentity?: boolean;
    featureFlags?: Record<string, boolean>;
    organizationId?: string;
  } = {}
): Promise<NavigationCloudServer> {
  const server = createServer((request, response) => {
    if (
      routeDesktopSessionRefresh(request, response, options.organizationId) ||
      routeUnmodeledComputeTargetRegister(request, response)
    ) {
      return;
    }
    if (options.staffIdentity && routeStaffIdentity(request, response)) {
      return;
    }
    if (
      options.featureFlags &&
      routeFeatureFlags(request, response, options.featureFlags)
    ) {
      return;
    }
    if (options.extraRoutes?.(request, response)) {
      return;
    }
    if (!routeNavigationViewModel(request, response)) {
      rejectNotFound(response);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Navigation view-model stand-in did not bind.");
  }
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

function routeFeatureFlags(
  request: IncomingMessage,
  response: ServerResponse,
  flags: Record<string, boolean>
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method !== "GET" || url.pathname !== "/desktop/feature-flags") {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  writeApiResult(response, {
    userId: AUTHENTICATED_USER_ID,
    resolved: true,
    flags,
  });
  return true;
}

function routeStaffIdentity(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method !== "GET" || url.pathname !== "/desktop/identity") {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  writeApiResult(response, {
    userId: AUTHENTICATED_USER_ID,
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    email: "ada@closedloop.ai",
    firstName: "Ada",
    lastName: null,
    organizationName: null,
  });
  return true;
}

function routeNavigationViewModel(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (request.method !== "GET" || url.pathname !== "/navigation/view-model") {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    rejectUnauthorized(response);
    return true;
  }
  const destinations: Record<string, { status: string }> = {};
  for (const id of url.searchParams.getAll("destinations")) {
    destinations[id] = { status: GRANTED_DESTINATION_STATUS };
  }
  writeApiResult(response, {
    destinations,
    organizationId: "org-e2e",
    projectionStatus: "ready",
    standing: "member",
  });
  return true;
}
