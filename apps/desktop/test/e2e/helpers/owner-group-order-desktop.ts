import fs from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import os from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import {
  answerOwnerOrderRequest,
  OWNER_ORDER_ROSTER,
  OWNER_ORDER_ROWS,
} from "../../../../../e2e/helpers/owner-group-order-fixture.ts";
import { launchAuthenticatedDesktopApp } from "./authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./branch-details-authenticated-cloud";
import { drainedCloudReadReadiness } from "./desktop-app";
import { projectCloudRoutes, projectId, root } from "./projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./session-detail-authenticated-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./shell-navigation-cloud";

export const OWNER_ORDER_DESKTOP_TIMEOUT_MS = 30_000;

const LIST_FLAGS = { labsNav: true };

export async function withOwnerOrderListsApp(
  profileId: string,
  body: (page: Page) => Promise<void>
): Promise<void> {
  const server = await startNavigationCloudServer({
    featureFlags: LIST_FLAGS,
    extraRoutes: routeOwnerOrderLists,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), `desktop-${profileId}-`)
  );
  try {
    const { page, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: LIST_FLAGS,
      profileId,
      profileName: "Owner group order E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await body(page);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
}

export async function withOwnerOrderProjectApp(
  prefix: string,
  body: (page: Page) => Promise<void>
): Promise<void> {
  const fixture = projectCloudRoutes();
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: (request, response) =>
      routeOwnerOrderTree(request, response) ||
      fixture.route(request, response),
  });
  const dirs = makeSeededSessionsDirs(prefix);
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
          [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await body(page);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

function routeOwnerOrderLists(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/desktop/identity") {
    writeApiResult(response, {
      userId: AUTHENTICATED_USER_ID,
      organizationId: AUTHENTICATED_ORGANIZATION_ID,
      email: "ada@closedloop.ai",
      firstName: "Ada",
      lastName: "Lovelace",
      organizationName: "Closedloop",
      organizationSlug: "closedloop-ai",
    });
    return true;
  }
  if (url.pathname === "/documents") {
    writeApiResult(
      response,
      answerOwnerOrderRequest(url, AUTHENTICATED_ORGANIZATION_ID)
    );
    return true;
  }
  if (url.pathname === "/users") {
    writeApiResult(response, OWNER_ORDER_ROSTER);
    return true;
  }
  if (
    url.pathname === "/projects" ||
    url.pathname === "/custom-fields" ||
    url.pathname === "/tags" ||
    url.pathname === "/artifacts/favorites"
  ) {
    writeApiResult(response, []);
    return true;
  }
  if (url.pathname === "/artifacts/collaborators") {
    writeApiResult(response, { results: [] });
    return true;
  }
  return false;
}

function routeOwnerOrderTree(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname !== `/projects/${projectId}/tree`) {
    return false;
  }
  if (
    request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
  ) {
    return false;
  }
  writeApiResult(response, {
    externalParents: [],
    projectVersion: "owner-order-v1",
    nodes: OWNER_ORDER_ROWS.map((row) => ({
      root: {
        ...root,
        id: row.id,
        slug: null,
        name: row.title,
        assigneeId: row.owner?.id ?? null,
        assignee: row.owner,
      },
      children: [],
    })),
  });
  return true;
}
