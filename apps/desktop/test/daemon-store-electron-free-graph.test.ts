import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  electronOnlyViolations,
  unreadableMessage,
} from "./helpers/electron-free-graph-walk.js";

const DAEMON_STORE_MODULES = [
  "src/main/settings/settings-store.ts",
  "src/main/settings/sign-out-cleanup-state.ts",
  "src/main/settings/api-key-store.ts",
  "src/main/session/desktop-session-store.ts",
  "src/main/command-signing/gateway-signing-key-store.ts",
  "src/main/util/node-uuid-store.ts",
  "src/main/agent-monitor/agent-monitor-hooks.ts",
  "src/main/session/wire-org-directory-persistence.ts",
  "src/main/session/org-directory-persistence-store.ts",
  "src/main/cost/admin-key-store.ts",
  "src/main/util/electron-safe-storage.ts",
  "src/main/util/persistent-store.ts",
  "src/daemon/daemon-paths.ts",
  "src/daemon/daemon-stores.ts",
  "src/daemon/keychain/keychain-safe-storage.ts",
  "src/daemon/daemon-auth-context.ts",
  "src/daemon/daemon-browser.ts",
  "src/daemon/daemon-device-identity.ts",
  "src/daemon/daemon-login.ts",
  "src/daemon/daemon-logout.ts",
  "src/daemon/daemon-session-runtime.ts",
  "src/daemon/daemon-sign-in-status.ts",
  "src/main/onboarding/desktop-device-onboarding-client.ts",
  "src/main/session/desktop-session-manager.ts",
  "src/main/session/desktop-session-client.ts",
  "src/main/auth/desktop-pop.ts",
  "src/main/auth/desktop-pop-sign-utils.ts",
  "src/main/auth/desktop-identity-client.ts",
  "src/main/auth/gateway-identity.ts",
  "src/daemon/daemon-main.ts",
  "src/daemon/daemon-root.ts",
  "src/daemon/daemon-control-client.ts",
];

describe("daemon modules are electron-free (ISS-13454, ISS-13455, ISS-13457)", () => {
  test("no settings, credential or sign-in module reaches electron, electron-log or electron-store at link time", () => {
    const { violations, unreadable } = electronOnlyViolations(
      new Map(DAEMON_STORE_MODULES.map((file) => [file, file]))
    );

    assert.deepEqual(unreadable, [], unreadableMessage(unreadable));
    assert.deepEqual(
      violations,
      [],
      `These store modules reach an Electron-only package at link time, so the headless daemon cannot load them under plain Node:\n${violations.join("\n")}`
    );
  });
});
