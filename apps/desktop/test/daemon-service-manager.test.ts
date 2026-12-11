import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DAEMON_HOME_ENV } from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { LAUNCHD_LABEL } from "../src/daemon/service/launchd-service.js";
import {
  HOMEBREW_PREFIX_ENV,
  resolveServiceManager,
} from "../src/daemon/service/resolve-service-manager.js";
import type { ServiceCommandRunner } from "../src/daemon/service/service-command.js";
import { ServiceManagerKind } from "../src/daemon/service/service-manager.js";

const NOT_LOADED = 113;

describe("resolveServiceManager", () => {
  let home: string;
  const calls: string[][] = [];
  const run: ServiceCommandRunner = (file, args) => {
    calls.push([file, ...args]);
    const status = args[0] === "print" ? NOT_LOADED : 0;
    return Promise.resolve({ status, stdout: "", stderr: "" });
  };

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "daemon-service-manager-"));
    calls.length = 0;
  });

  afterEach(() => {
    rmSync(home, { recursive: true, force: true });
  });

  const resolve = (env: Record<string, string | undefined>) =>
    resolveServiceManager({
      platform: "darwin",
      env,
      homeDir: home,
      dataDir: join(home, "data"),
      uid: 501,
      nodePath: "/opt/homebrew/bin/node",
      cliPath: "/opt/homebrew/opt/closedloop/libexec/bin/closedloop.mjs",
      run,
    });

  it("uses brew services for a Homebrew install on the default data dir", () => {
    expect(resolve({ [HOMEBREW_PREFIX_ENV]: "/opt/homebrew" })?.kind).toBe(
      ServiceManagerKind.Homebrew
    );
  });

  it("starts a Homebrew install's data dir override in a unit that carries it", async () => {
    const override = join(home, "profile");
    const manager = resolve({
      [HOMEBREW_PREFIX_ENV]: "/opt/homebrew",
      [DAEMON_HOME_ENV]: override,
    });

    await manager?.ensureRunning();

    expect(manager?.kind).toBe(ServiceManagerKind.Launchd);
    expect(calls.some(([file]) => file.endsWith("/brew"))).toBe(false);
    const plist = readFileSync(
      join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`),
      "utf8"
    );
    expect(plist).toContain(`<key>${DAEMON_HOME_ENV}</key>`);
    expect(plist).toContain(`<string>${override}</string>`);
  });
});
