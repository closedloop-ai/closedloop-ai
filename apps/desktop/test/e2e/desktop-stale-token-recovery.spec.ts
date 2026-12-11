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
import { SettingsPanelId } from "@repo/api/src/types/settings-panel.ts";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { openSettingsPanel, seedDesktopSettings } from "./helpers/desktop-app";
import { memberSettingsViewModel } from "./helpers/settings-v2-connected-devices-cloud";

const LABEL = "desktop-stale-token-recovery";
const WEB_APP_ORIGIN = "http://127.0.0.1:3000";
const SESSION_REFRESH_PATH = "/desktop/session/refresh";
const VIEW_MODEL_PATH = "/settings/view-model";
const BROWSER_SESSIONS_PATH = "/settings/browser-sessions";
const COMPUTE_TARGETS_PATH = "/compute-targets";
const API_KEY_IDENTITY_PATH = "/me";
const SOCKET_HANDSHAKE_PATH = "/socket.io/";
const SYNC_SECTION_SELECTOR = "[data-this-device-sync-policy]";
const MOUNT_TIMEOUT_MS = 45_000;
const TOKEN_EXPIRY = "2027-08-07T00:00:00.000Z";
const UNAUTHORIZED_STATUS = 401;

type StaleTokenCloudServer = {
  close: () => Promise<void>;
  origin: string;
  statusBearers: string[];
  refreshCount: () => number;
  refusedAttempts: () => number;
};

test("ISS-9701: a refused access token is re-minted and the read recovers", async () => {
  test.setTimeout(180_000);

  const claudeHome = fs.mkdtempSync(path.join(os.tmpdir(), `${LABEL}-claude-`));
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${LABEL}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${LABEL}-udd-`));
  const server = await startStaleTokenCloudServer();

  try {
    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          activeConfigId: `${LABEL}-profile`,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: `${LABEL}-profile`,
              name: "Stale Token Recovery E2E",
              webAppOrigin: WEB_APP_ORIGIN,
            },
          ],
        });
      },
      env: {
        CLAUDE_HOME: claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: codexHome,
      },
      userDataDir,
    });

    try {
      const shell = await openSettingsPanel(page, {
        panel: SettingsPanelId.ConnectedDevices,
        timeoutMs: MOUNT_TIMEOUT_MS,
      });

      await expect(shell.locator(SYNC_SECTION_SELECTOR)).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });

      const refusedAttempts = server.refusedAttempts();
      expect(refusedAttempts).toBeGreaterThan(1);

      expect(server.statusBearers.at(-1)).not.toBe(server.statusBearers[0]);
      expect(new Set(server.statusBearers).size).toBe(2);

      expect(server.refreshCount()).toBe(2);

      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
});

function startStaleTokenCloudServer(): Promise<StaleTokenCloudServer> {
  const statusBearers: string[] = [];
  let minted = 0;
  let refusedToken: string | null = null;

  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;

    if (request.method === "POST" && pathname === SESSION_REFRESH_PATH) {
      minted += 1;
      const accessToken = `stale-token-recovery-access-${minted}`;
      refusedToken ??= accessToken;
      writeJson(response, {
        accessToken,
        accessTokenExpiresAt: TOKEN_EXPIRY,
        refreshToken: `stale-token-recovery-refresh-${minted}`,
        refreshTokenExpiresAt: TOKEN_EXPIRY,
        userId: AUTHENTICATED_USER_ID,
        organizationId: AUTHENTICATED_ORGANIZATION_ID,
      });
      return;
    }

    const bearer = bearerOf(request);
    if (
      request.method !== "GET" ||
      (pathname !== API_KEY_IDENTITY_PATH && pathname !== SOCKET_HANDSHAKE_PATH)
    ) {
      statusBearers.push(bearer);
    }
    if (bearer === refusedToken) {
      refuse(response);
      return;
    }

    if (request.method === "GET" && pathname === VIEW_MODEL_PATH) {
      writeJson(response, { success: true, data: memberSettingsViewModel() });
      return;
    }
    if (request.method === "GET" && pathname === BROWSER_SESSIONS_PATH) {
      writeJson(response, {
        success: true,
        data: {
          currentSessionKnown: false,
          limit: 20,
          offset: 0,
          sessions: [],
          totalCount: 0,
        },
      });
      return;
    }
    if (request.method === "GET" && pathname === COMPUTE_TARGETS_PATH) {
      writeJson(response, { success: true, data: [] });
      return;
    }

    response.statusCode = 404;
    writeJson(response, { success: false, error: "not found" });
  });

  return new Promise<StaleTokenCloudServer>((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") {
        throw new Error("stale-token cloud server did not bind.");
      }
      resolve({
        origin: `http://127.0.0.1:${address.port}`,
        statusBearers,
        refreshCount: () => minted,
        refusedAttempts: () =>
          statusBearers.filter((bearer) => bearer === refusedToken).length,
        close: () => closeServer(server),
      });
    });
  });
}

function refuse(response: ServerResponse): void {
  response.statusCode = UNAUTHORIZED_STATUS;
  writeJson(response, { success: false, error: "Unauthorized" });
}

function bearerOf(request: IncomingMessage): string {
  const header = request.headers.authorization ?? "";
  return header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
}

function writeJson(response: ServerResponse, body: unknown): void {
  response.setHeader("Content-Type", "application/json");
  response.end(JSON.stringify(body));
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve, rejectClose) => {
    server.close((error) => {
      if (error) {
        rejectClose(error);
        return;
      }
      resolve();
    });
  });
}
