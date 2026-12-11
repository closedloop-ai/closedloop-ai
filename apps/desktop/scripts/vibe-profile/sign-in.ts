import { spawn } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { z } from "zod";
import { signDesktopPopHeaders } from "../../src/main/auth/desktop-pop.js";
import {
  type DesktopSessionTokens,
  refreshDesktopSession,
} from "../../src/main/session/desktop-session-client.js";
import type { DesktopSessionRecord } from "../../src/main/session/desktop-session-store.js";
import { dataSyncLevelToBooleans } from "../../src/shared/data-sync-level.js";
import { E2E_DESKTOP_SETTINGS_SEED } from "../../test/e2e/helpers/e2e-desktop-settings-seed";
import { readVibeAuthMaterial } from "./auth-material";
import { withKeychainMode } from "./keychain-mode";
import {
  resolveElectronBinary,
  type VibeProfileOrigins,
  vibeProfileLaunchEnv,
} from "./launch-env";
import { VibeOriginKind } from "./origin-policy";
import {
  mergeProfileSettings,
  VIBE_PROFILE_FILE,
  vibeProfilePath,
} from "./profile-layout";

const REFRESH_PATH = "/desktop/session/refresh";
const SAFE_STORAGE_HELPER = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "safe-storage-encrypt.mjs"
);

const encryptedPayloadSchema = z.object({
  session: z.string().min(1),
  signingKey: z.string().min(1),
});

export type VibeSignInOrigins = VibeProfileOrigins & {
  readonly originKind: VibeOriginKind;
};

export async function signInVibeProfile(
  profileDir: string,
  origins: VibeSignInOrigins,
  log: (message: string) => void
): Promise<{ userId: string; organizationId: string }> {
  if (!existsSync(vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Store))) {
    throw new Error(`${profileDir} is not a prepared vibe profile (no store)`);
  }
  if (existsSync(vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Session))) {
    throw new Error(
      `${profileDir} is already signed in; its refresh token has rotated past the auth material, so prepare a fresh profile`
    );
  }
  const { material, privateKeyPkcs8Pem } = readVibeAuthMaterial(profileDir);
  const tokens = await refreshSeededSession(
    origins,
    material.refreshToken,
    material.gatewayId,
    privateKeyPkcs8Pem
  );
  log(`refreshed the seeded session for user ${tokens.userId}`);
  const record: DesktopSessionRecord = {
    refreshToken: tokens.refreshToken,
    refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
    userId: tokens.userId,
    organizationId: tokens.organizationId,
    gatewayId: material.gatewayId,
  };
  const encrypted = await encryptWithSafeStorage(profileDir, origins, {
    serializedSession: JSON.stringify(record),
    privateKeyPkcs8Pem,
  });
  writeFileSync(
    vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Session),
    JSON.stringify({ encryptedSession: encrypted.session }),
    { mode: 0o600 }
  );
  writeFileSync(
    vibeProfilePath(profileDir, VIBE_PROFILE_FILE.SigningKeys),
    JSON.stringify({
      encryptedPrivateKeysByGatewayId: {
        [material.gatewayId]: encrypted.signingKey,
      },
    }),
    { mode: 0o600 }
  );
  mergeProfileSettings(
    profileDir,
    vibeDesktopSettings(origins, material.gatewayId, tokens.organizationId)
  );
  log(
    `wrote the encrypted session, signing key and ${SIGN_IN_TARGET[origins.originKind].settingsLabel} settings`
  );
  return { userId: tokens.userId, organizationId: tokens.organizationId };
}

export function vibeDesktopSettings(
  origins: VibeSignInOrigins,
  gatewayId: string,
  organizationId: string
): Record<string, unknown> {
  const target = SIGN_IN_TARGET[origins.originKind];
  return {
    ...E2E_DESKTOP_SETTINGS_SEED,
    ...vibeSyncOff(),
    activeConfigId: target.configId,
    apiOrigin: origins.apiOrigin,
    inviteSpotlightAnsweredOrganizationIds: [organizationId],
    savedConfigs: [
      {
        apiOrigin: origins.apiOrigin,
        gatewayId,
        id: target.configId,
        name: target.configName ?? origins.apiOrigin,
        webAppOrigin: origins.webOrigin,
      },
    ],
  };
}

async function refreshSeededSession(
  origins: VibeSignInOrigins,
  refreshToken: string,
  gatewayId: string,
  privateKeyPkcs8Pem: string
): Promise<DesktopSessionTokens> {
  const { apiOrigin } = origins;
  const target = SIGN_IN_TARGET[origins.originKind];
  await warmRefreshRoute(apiOrigin, target.warmupTimeoutMs);
  const result = await refreshDesktopSession({
    apiOrigin,
    refreshToken,
    popSigner: (request) =>
      signDesktopPopHeaders({ ...request, gatewayId, privateKeyPkcs8Pem }),
  });
  if (!result.ok) {
    throw new Error(
      `POST ${apiOrigin}${REFRESH_PATH} failed: ${result.error}. ${target.refreshFailureHint}`
    );
  }
  return result.value;
}

async function warmRefreshRoute(
  apiOrigin: string,
  timeoutMs: number
): Promise<void> {
  try {
    await fetch(new URL(REFRESH_PATH, apiOrigin), {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (error) {
    throw new Error(
      `the API at ${apiOrigin} did not answer: ${error instanceof Error ? error.message : String(error)}`
    );
  }
}

function encryptWithSafeStorage(
  profileDir: string,
  origins: VibeProfileOrigins,
  payload: { serializedSession: string; privateKeyPkcs8Pem: string }
): Promise<z.infer<typeof encryptedPayloadSchema>> {
  const launch = vibeProfileLaunchEnv(profileDir, origins);
  const electronBinary = resolveElectronBinary();
  return new Promise((resolve, reject) => {
    const child = spawn(
      electronBinary,
      safeStorageHelperArgs(SAFE_STORAGE_HELPER, launch.args),
      {
        env: {
          ...process.env,
          ...launch.env,
          VIBE_SAFE_STORAGE_PAYLOAD: JSON.stringify(payload),
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      const line = stdout.trim().split("\n").at(-1) ?? "";
      if (code !== 0 || line.length === 0) {
        reject(
          new Error(`safe-storage helper exited ${code}: ${stderr.trim()}`)
        );
        return;
      }
      try {
        resolve(encryptedPayloadSchema.parse(JSON.parse(line)));
      } catch (error) {
        reject(error);
      }
    });
  });
}

export function safeStorageHelperArgs(
  helper: string,
  launchArgs: readonly string[],
  platform: NodeJS.Platform = process.platform
): string[] {
  const linux =
    platform === "linux" ? ["--no-sandbox", "--password-store=basic"] : [];
  return [...linux, helper, ...withKeychainMode(launchArgs, platform)];
}

type SignInTarget = {
  readonly configId: string;
  readonly configName: string | null;
  readonly settingsLabel: string;
  readonly warmupTimeoutMs: number;
  readonly refreshFailureHint: string;
};

const SIGN_IN_TARGET: Record<VibeOriginKind, SignInTarget> = {
  [VibeOriginKind.Loopback]: {
    configId: "vibe-local-stack",
    configName: "Vibe local stack",
    settingsLabel: "local-stack",
    warmupTimeoutMs: 300_000,
    refreshFailureHint:
      "The API needs the desktop-auth seed stage's rows for this profile's auth material and DESKTOP_SESSION_JWT_SECRET set.",
  },
  [VibeOriginKind.BranchPreview]: {
    configId: "vibe-branch-preview",
    configName: null,
    settingsLabel: "branch-preview",
    warmupTimeoutMs: 60_000,
    refreshFailureHint:
      "The preview needs this profile's `vibe:profile auth-claim` registered for your user in the branch's preview schema, and DESKTOP_SESSION_JWT_SECRET set on the preview API.",
  },
};

function vibeSyncOff(): Record<string, unknown> {
  const off = dataSyncLevelToBooleans(DataSyncLevel.Off);
  return {
    dataSyncLevel: DataSyncLevel.Off,
    cloudConnectionEnabled: off.cloudConnectionEnabled,
    transcriptSyncEnabled: off.transcriptSyncEnabled,
  };
}
