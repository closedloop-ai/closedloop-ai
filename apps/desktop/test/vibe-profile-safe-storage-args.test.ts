import assert from "node:assert/strict";
import { describe, expect, it } from "vitest";
import { MOCK_KEYCHAIN_ARG } from "../scripts/vibe-profile/keychain-mode";
import { vibeProfileLaunchCommand } from "../scripts/vibe-profile/launch";
import { vibeProfileLaunchEnv } from "../scripts/vibe-profile/launch-env";
import { safeStorageHelperArgs } from "../scripts/vibe-profile/sign-in";

const HELPER = "scripts/vibe-profile/safe-storage-encrypt.mjs";
const LAUNCH_ARGS = ["--user-data-dir=synthetic/profile"];

describe("safeStorageHelperArgs", () => {
  it("on Linux, drops the sandbox a runner cannot set up and selects the walk's basic_text backend", () => {
    assert.deepEqual(safeStorageHelperArgs(HELPER, LAUNCH_ARGS, "linux"), [
      "--no-sandbox",
      "--password-store=basic",
      HELPER,
      ...LAUNCH_ARGS,
    ]);
  });

  it("keeps the sandbox on macOS and selects the mock keychain the walk's Electron loader uses (ISS-14026 AC-1 retires the old native-backend expectation)", () => {
    assert.deepEqual(safeStorageHelperArgs(HELPER, LAUNCH_ARGS, "darwin"), [
      HELPER,
      ...LAUNCH_ARGS,
      MOCK_KEYCHAIN_ARG,
    ]);
  });
});

describe("AC-1 AC-4 one keychain backend for the vibe profile on macOS (ISS-14026)", () => {
  const ORIGINS = {
    apiOrigin: "http://127.0.0.1:3002",
    webOrigin: "http://127.0.0.1:3000",
  };
  const PROFILE = "synthetic/profile";

  it("seals the session with the mock keychain the Playwright loader launches with", () => {
    const { args } = vibeProfileLaunchEnv(PROFILE, ORIGINS, "darwin");
    const helperArgs = safeStorageHelperArgs(HELPER, args, "darwin");
    expect(helperArgs[0]).toBe(HELPER);
    expect(helperArgs).toContain(MOCK_KEYCHAIN_ARG);
    expect(MOCK_KEYCHAIN_ARG).toBe("--use-mock-keychain");
  });

  it.each(["linux", "win32"] as const)(
    "adds no mock keychain switch on %s",
    (platform) => {
      const { args } = vibeProfileLaunchEnv(PROFILE, ORIGINS, platform);
      expect(args).not.toContain(MOCK_KEYCHAIN_ARG);
      expect(safeStorageHelperArgs(HELPER, args, platform)).not.toContain(
        MOCK_KEYCHAIN_ARG
      );
    }
  );

  it("launches the bridge and the real window with the same switch the helper sealed under", () => {
    const platform = Object.getOwnPropertyDescriptor(process, "platform");
    Object.defineProperty(process, "platform", { value: "darwin" });
    try {
      const launch = vibeProfileLaunchCommand(PROFILE, ORIGINS, {});
      expect(launch.args).toContain(MOCK_KEYCHAIN_ARG);
      expect(launch.args.indexOf("--")).toBeLessThan(
        launch.args.indexOf(MOCK_KEYCHAIN_ARG)
      );
    } finally {
      if (platform) {
        Object.defineProperty(process, "platform", platform);
      }
    }
  });
});
