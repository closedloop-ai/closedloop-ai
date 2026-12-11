import { createRequire } from "node:module";
import path from "node:path";
import { VIBE_SEED_MACHINE_NAME } from "@repo/api/src/vibe-seed-corpus";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../../src/main/lifecycle/loopback-port-isolation.js";
import { DESKTOP_MACHINE_NAME_ENV } from "../../src/main/machine-name.js";
import { DEV_UPDATE_CHECK_DISABLED_ENV } from "../../src/main/update/dev-update-check-gate.js";
import { keychainModeArgs } from "./keychain-mode";
import { vibeProfileHarnessHomes } from "./profile-layout";

export const USER_DATA_DIR_ARG = "--user-data-dir=";

export type VibeProfileOrigins = {
  readonly apiOrigin: string;
  readonly webOrigin: string;
};

export type VibeProfileLaunch = {
  readonly env: Record<string, string>;
  readonly args: string[];
};

export function vibeProfileLaunchEnv(
  profileDir: string,
  origins: VibeProfileOrigins,
  platform: NodeJS.Platform = process.platform
): VibeProfileLaunch {
  const harnessHomes = vibeProfileHarnessHomes(profileDir);
  return {
    env: {
      ...harnessHomes,
      CLAUDE_CONFIG_DIR: harnessHomes.CLAUDE_HOME,
      CL_AUTH_API_ORIGIN: origins.apiOrigin,
      CL_WEB_APP_ORIGIN: origins.webOrigin,
      CLOSEDLOOP_DESKTOP_TELEMETRY_EGRESS: "0",
      [DESKTOP_MACHINE_NAME_ENV]: VIBE_SEED_MACHINE_NAME,
      [DEV_UPDATE_CHECK_DISABLED_ENV]: "1",
    },
    args: [
      `${USER_DATA_DIR_ARG}${path.resolve(profileDir)}`,
      E2E_EPHEMERAL_LOOPBACK_PORTS_ARG,
      ...keychainModeArgs(platform),
    ],
  };
}

export function resolveElectronBinary(): string {
  const binary: unknown = createRequire(import.meta.url)("electron");
  if (typeof binary !== "string") {
    throw new Error("the electron package did not resolve to a binary path");
  }
  return binary;
}
