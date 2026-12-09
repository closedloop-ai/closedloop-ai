import fs from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { WORKSPACE_MENU_TRIGGER_LABEL } from "@repo/api/src/types/workspace-menu.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  closeServer,
  createAuthenticatedDesktopSessionRecord,
  rejectNotFound,
  rejectUnauthorized,
  routeDesktopSessionRefresh,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  drainedCloudReadReadiness,
  gotoHash,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const SPEC_TIMEOUT_MS = 180_000;
const STEP_BUDGET_MS = 30_000;
const PROFILE_ID = "iss-11465-identity-images-profile";
const HEADER_REGION = '[data-sidebar="header"]';
const IDENTITY_EMAIL = "ada@closedloop.ai";

const ORGANIZATION_LOGO_URL =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPjxyZWN0IHdpZHRoPSI4IiBoZWlnaHQ9IjgiIGZpbGw9IiMxZDRlZDgiLz48L3N2Zz4=";
const USER_AVATAR_URL =
  "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPjxjaXJjbGUgY3g9IjQiIGN5PSI0IiByPSI0IiBmaWxsPSIjYjkxYzFjIi8+PC9zdmc+";
const REFUSED_AVATAR_URL = "https://avatars.iss-11465.invalid/ada.png";

test("renders the organization logo and the user avatar in the launched desktop menu", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const server = await startIdentityCloudServer({
    organizationImageUrl: ORGANIZATION_LOGO_URL,
    userImageUrl: USER_AVATAR_URL,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-identity-images-e2e-")
  );
  try {
    const { page, pageErrors, cleanup } = await launchIdentityDesktop({
      apiOrigin: server.origin,
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");

      const trigger = page
        .locator(HEADER_REGION)
        .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
      await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });

      await expect(trigger.locator("img")).toHaveAttribute(
        "src",
        ORGANIZATION_LOGO_URL,
        { timeout: STEP_BUDGET_MS }
      );

      await trigger.click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(menu.getByText(IDENTITY_EMAIL)).toBeVisible();

      await expect(menu.locator("img")).toHaveAttribute(
        "src",
        USER_AVATAR_URL,
        { timeout: STEP_BUDGET_MS }
      );

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

test("falls back to the initial for an avatar origin the packaged policy refuses", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const server = await startIdentityCloudServer({
    organizationImageUrl: ORGANIZATION_LOGO_URL,
    userImageUrl: REFUSED_AVATAR_URL,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-identity-refused-avatar-e2e-")
  );
  try {
    const { page, cleanup } = await launchIdentityDesktop({
      apiOrigin: server.origin,
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await gotoHash(page, "/dashboard");

      const trigger = page
        .locator(HEADER_REGION)
        .getByRole("button", { name: WORKSPACE_MENU_TRIGGER_LABEL });
      await expect(trigger).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(trigger.locator("img")).toHaveAttribute(
        "src",
        ORGANIZATION_LOGO_URL,
        { timeout: STEP_BUDGET_MS }
      );

      await trigger.click();
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible({ timeout: STEP_BUDGET_MS });
      await expect(menu.getByText(IDENTITY_EMAIL)).toBeVisible();

      await expect(
        menu.locator(`img[src="${REFUSED_AVATAR_URL}"]`)
      ).toHaveCount(0);
      await expect(menu.locator("img")).toHaveCount(0);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

async function launchIdentityDesktop({
  apiOrigin,
  sameProcessSessionSeed,
  userDataDir,
}: {
  apiOrigin: string;
  sameProcessSessionSeed?: ReturnType<
    typeof createAuthenticatedDesktopSessionRecord
  >;
  userDataDir: string;
}) {
  return await launchAuthenticatedDesktopApp({
    sameProcessSessionSeed,
    env: { CL_AUTH_API_ORIGIN: apiOrigin },
    beforeLaunch: (launchUserDataDir) => {
      seedDesktopSettings(launchUserDataDir, {
        activeConfigId: PROFILE_ID,
        apiOrigin,
        cloudConnectionEnabled: true,
        savedConfigs: [
          {
            apiOrigin,
            gatewayId: AUTHENTICATED_GATEWAY_ID,
            id: PROFILE_ID,
            name: "ISS-11465 Identity Images E2E",
            webAppOrigin: "http://127.0.0.1:3000",
          },
        ],
      });
    },
    cloudReadReadiness: drainedCloudReadReadiness(),
    userDataDir,
  });
}

async function startIdentityCloudServer(images: {
  organizationImageUrl: string;
  userImageUrl: string;
}): Promise<{ origin: string; server: Server }> {
  const server = createServer((request, response) => {
    if (routeDesktopSessionRefresh(request, response)) {
      return;
    }
    if (!routeDesktopIdentity(request, response, images)) {
      rejectNotFound(response);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Desktop identity stand-in did not bind.");
  }
  return { origin: `http://127.0.0.1:${address.port}`, server };
}

function routeDesktopIdentity(
  request: IncomingMessage,
  response: ServerResponse,
  images: { organizationImageUrl: string; userImageUrl: string }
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
    email: IDENTITY_EMAIL,
    firstName: "Ada",
    lastName: "Lovelace",
    organizationId: AUTHENTICATED_ORGANIZATION_ID,
    organizationImageUrl: images.organizationImageUrl,
    organizationName: "Closedloop",
    organizationSlug: "closedloop",
    userId: AUTHENTICATED_USER_ID,
    userImageUrl: images.userImageUrl,
  });
  return true;
}
