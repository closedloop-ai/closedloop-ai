import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { FEATURE_FLAGS } from "../src/shared/feature-flags.js";

const tempDirs: string[] = [];

export function makeFeatureFlagStore(
  seed: Record<string, unknown> = {}
): SettingsStore {
  return openFeatureFlagStore(makeFeatureFlagStoreDir(seed));
}

export function cleanupFeatureFlagStores(): void {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  for (const def of FEATURE_FLAGS) {
    if (def.envOverride) {
      delete process.env[def.envOverride];
    }
  }
}

const STORE_NAME = "test-settings";

export function makeFeatureFlagStoreDir(
  seed: Record<string, unknown> = {}
): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "feature-flags-"));
  tempDirs.push(tmpDir);
  if (Object.keys(seed).length > 0) {
    fs.writeFileSync(
      path.join(tmpDir, `${STORE_NAME}.json`),
      JSON.stringify(seed)
    );
  }
  return tmpDir;
}

export function openFeatureFlagStore(dir: string): SettingsStore {
  return new SettingsStore({ cwd: dir, name: STORE_NAME });
}
