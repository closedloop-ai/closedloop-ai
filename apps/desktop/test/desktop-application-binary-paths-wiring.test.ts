import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test, vi } from "vitest";
import type { DesktopServices } from "../src/main/composition/desktop-services.js";
import type { SettingsStore } from "../src/main/settings/settings-store.js";
import type { BinaryPaths } from "../src/shared/cli-binary-tools.js";

const harness = vi.hoisted(() => ({ profileDir: "" }));

vi.mock("electron", () => {
  const app = {
    isPackaged: false,
    getName: () => "Closedloop",
    getVersion: () => "0.0.0-test",
    getPath: () => harness.profileDir,
    isReady: () => false,
    whenReady: () => Promise.resolve(),
    on: () => undefined,
  };
  return {
    app,
    dialog: {},
    shell: {},
    ipcMain: { handle: () => undefined, on: () => undefined },
    default: { app },
  };
});

vi.mock("electron-updater", () => {
  const autoUpdater = { on: () => undefined, logger: null };
  return { default: { autoUpdater }, autoUpdater };
});

const { DesktopApplication } = await import("../src/main/app.js");
const {
  configureBinaryPathsResolver,
  getOverrideBinaryPaths,
  getResolvedGitPathAsync,
} = await import("../src/server/operations/binary-path-overrides.js");

beforeEach(() => {
  harness.profileDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-binary-paths-wiring-")
  );
});

afterEach(() => {
  configureBinaryPathsResolver(null);
  fs.rmSync(harness.profileDir, { recursive: true, force: true });
});

test("the application routes binary resolution through the settings store's overrides", async () => {
  let stored: BinaryPaths = { git: process.execPath };
  const settingsStore = fake<SettingsStore>({
    getBinaryPaths: () => stored,
    getWebAppOrigin: () => "http://localhost:3000",
    getCloudConnectionEnabled: () => false,
  });
  assert.equal(getOverrideBinaryPaths(), null);

  new DesktopApplication(undefined, fake<DesktopServices>({ settingsStore }));

  assert.equal(await getResolvedGitPathAsync(), process.execPath);
  stored = { claude: "/opt/override/claude" };
  assert.deepEqual(getOverrideBinaryPaths(), stored);
});

function fake<T extends object>(overrides: Partial<T>): T {
  return new Proxy(overrides, {
    get: (target, key) =>
      key in target ? Reflect.get(target, key) : inertStub(),
  }) as T;
}

function inertStub(): unknown {
  return new Proxy(() => undefined, {
    get: (_target, key) => (key === "then" ? undefined : inertStub()),
    apply: () => inertStub(),
  });
}
