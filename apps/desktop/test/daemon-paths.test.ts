import assert from "node:assert/strict";
import path from "node:path";
import {
  DAEMON_HOME_ENV,
  type DaemonPathsInput,
  desktopUserDataDirs,
} from "@repo/api/src/types/session-mesh-local";
import { describe, test } from "vitest";
import {
  DaemonHomeConflictError,
  DaemonHomeNotAbsoluteError,
  resolveDaemonHome,
} from "../src/daemon/daemon-paths.js";

const HOME = "/home/tester";
const MAC_HOME = "/Users/tester";

function input(
  platform: NodeJS.Platform,
  env: Record<string, string | undefined> = {}
): DaemonPathsInput {
  return { platform, homeDir: platform === "darwin" ? MAC_HOME : HOME, env };
}

describe("resolveDaemonHome (ISS-13454)", () => {
  test("macOS defaults to Application Support/ClosedLoop Daemon", () => {
    assert.equal(
      resolveDaemonHome(input("darwin")),
      path.join(MAC_HOME, "Library", "Application Support", "ClosedLoop Daemon")
    );
  });

  test("Linux uses XDG_DATA_HOME, falling back to ~/.local/share", () => {
    assert.equal(
      resolveDaemonHome(input("linux", { XDG_DATA_HOME: "/data/xdg" })),
      "/data/xdg/closedloop-daemon"
    );
    assert.equal(
      resolveDaemonHome(input("linux")),
      path.join(HOME, ".local", "share", "closedloop-daemon")
    );
    assert.equal(
      resolveDaemonHome(input("linux", { XDG_DATA_HOME: "relative/xdg" })),
      path.join(HOME, ".local", "share", "closedloop-daemon")
    );
  });

  test("CLOSEDLOOP_DAEMON_HOME overrides the platform default", () => {
    assert.equal(
      resolveDaemonHome(input("linux", { [DAEMON_HOME_ENV]: "/srv/daemon" })),
      "/srv/daemon"
    );
    assert.equal(
      resolveDaemonHome(input("darwin", { [DAEMON_HOME_ENV]: "/srv/daemon" })),
      "/srv/daemon"
    );
  });

  test("an empty override is unset and a relative one is refused", () => {
    assert.equal(
      resolveDaemonHome(input("linux", { [DAEMON_HOME_ENV]: "" })),
      path.join(HOME, ".local", "share", "closedloop-daemon")
    );
    assert.throws(
      () => resolveDaemonHome(input("linux", { [DAEMON_HOME_ENV]: "rel" })),
      DaemonHomeNotAbsoluteError
    );
  });

  test("the default daemon home never equals or nests with Desktop's userData", () => {
    for (const platform of ["darwin", "linux"] as const) {
      for (const env of [{}, { XDG_DATA_HOME: "/x", XDG_CONFIG_HOME: "/x" }]) {
        const paths = input(platform, env);
        const home = resolveDaemonHome(paths);
        for (const desktop of desktopUserDataDirs(paths)) {
          assert.notEqual(home, desktop);
          assert.ok(!home.startsWith(`${desktop}${path.sep}`));
          assert.ok(!desktop.startsWith(`${home}${path.sep}`));
        }
      }
    }
  });

  test("an override that is, contains, or sits inside Desktop's userData is refused", () => {
    const appSupport = path.join(MAC_HOME, "Library", "Application Support");
    for (const override of [
      path.join(appSupport, "Closedloop"),
      path.join(appSupport, "Closedloop", "daemon"),
      path.join(appSupport, "ClosedLoop"),
      path.join(appSupport, "CLOSEDLOOP"),
      appSupport,
    ]) {
      assert.throws(
        () =>
          resolveDaemonHome(input("darwin", { [DAEMON_HOME_ENV]: override })),
        DaemonHomeConflictError,
        override
      );
    }
    assert.throws(
      () =>
        resolveDaemonHome(
          input("linux", {
            [DAEMON_HOME_ENV]: path.join(HOME, ".config", "Closedloop"),
          })
        ),
      DaemonHomeConflictError
    );
  });

  test("a sibling directory whose name only shares a prefix is not a conflict", () => {
    const sibling = path.join(
      MAC_HOME,
      "Library",
      "Application Support",
      "Closedloop-other"
    );
    assert.equal(
      resolveDaemonHome(input("darwin", { [DAEMON_HOME_ENV]: sibling })),
      sibling
    );
  });

  test("XDG_DATA_HOME pointed at Desktop's config dir is refused on Linux", () => {
    assert.throws(
      () =>
        resolveDaemonHome(
          input("linux", {
            XDG_CONFIG_HOME: "/cfg",
            XDG_DATA_HOME: "/cfg/Closedloop",
          })
        ),
      DaemonHomeConflictError
    );
  });
});
