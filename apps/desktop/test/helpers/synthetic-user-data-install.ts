import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LEGACY_DESKTOP_USER_DATA_DIR_NAME } from "../../src/main/lifecycle/userdata-migration.js";

export const LIVE_PROFILE_FILE = "agent-dashboard.sqlite";

export const DEFAULT_USER_DATA_DIR_NAME = "Closedloop";

export type SyntheticInstall = {
  appData: string;
  legacy: string;
  root: string;
};

export function createSyntheticInstall(
  roots: string[],
  legacyDirName: string = LEGACY_DESKTOP_USER_DATA_DIR_NAME
): SyntheticInstall {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "iss-8955-"));
  roots.push(root);
  const appData = path.join(root, "appdata");
  const legacy = path.join(appData, legacyDirName);
  fs.mkdirSync(legacy, { recursive: true });
  fs.writeFileSync(
    path.join(legacy, LIVE_PROFILE_FILE),
    "live profile contents"
  );
  return { appData, legacy, root };
}

export function removeSyntheticInstalls(roots: string[]): void {
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

export function liveProfileState(profileDir: string): {
  exists: boolean;
  entries: string[];
} {
  const exists = fs.existsSync(profileDir);
  return { exists, entries: exists ? fs.readdirSync(profileDir) : [] };
}

export const INTACT_LIVE_PROFILE = {
  exists: true,
  entries: [LIVE_PROFILE_FILE],
};

export const LIVE_PROFILE_MOVED =
  "the installed profile was moved out from under the running app";
