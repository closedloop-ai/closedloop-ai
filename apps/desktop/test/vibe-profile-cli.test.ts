import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "vitest";
import { VibeProfileCommand } from "../scripts/vibe-profile/args";
import { runVibeProfileCli } from "../scripts/vibe-profile/cli";
import { MOCK_KEYCHAIN_ARG } from "../scripts/vibe-profile/keychain-mode";
import { vibeProfileLaunchEnv } from "../scripts/vibe-profile/launch-env";

const NO_STORE_RE = /no Desktop store/;
const UNKNOWN_COMMAND_RE = /unknown command/;
const NOT_SIGNED_IN_RE = /is not signed in/;
const API = "http://localhost:4123";
const WEB = "http://localhost:4124";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function tempProfile(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "vibe-cli-"));
  dirs.push(dir);
  return dir;
}

describe("runVibeProfileCli", () => {
  it("prints launch-env as the shape the vibe CLI parses", async () => {
    const profile = tempProfile();
    const result = await runVibeProfileCli([
      VibeProfileCommand.LaunchEnv,
      "--profile",
      profile,
      "--api-origin",
      API,
      "--web-origin",
      WEB,
    ]);
    assert.deepEqual(result, {
      ok: true,
      ...vibeProfileLaunchEnv(profile, { apiOrigin: API, webOrigin: WEB }),
    });
  });

  it.each([
    ["darwin", true],
    ["linux", false],
  ] as const)(
    "AC-1 AC-4 launch-env on %s carries the mock keychain switch: %s",
    async (platform, expected) => {
      const original = Object.getOwnPropertyDescriptor(process, "platform");
      Object.defineProperty(process, "platform", { value: platform });
      try {
        const result = await runVibeProfileCli([
          VibeProfileCommand.LaunchEnv,
          "--profile",
          tempProfile(),
          "--api-origin",
          API,
          "--web-origin",
          WEB,
        ]);
        const args: unknown =
          typeof result === "object" && result !== null && "args" in result
            ? result.args
            : undefined;
        assert.ok(Array.isArray(args));
        assert.equal(args.includes(MOCK_KEYCHAIN_ARG), expected);
      } finally {
        if (original) {
          Object.defineProperty(process, "platform", original);
        }
      }
    }
  );

  it("fails counts on a profile that was never prepared", async () => {
    await assert.rejects(
      runVibeProfileCli([
        VibeProfileCommand.Counts,
        "--profile",
        tempProfile(),
      ]),
      NO_STORE_RE
    );
  });

  it("routes launch to the launcher, which refuses a profile never signed in", async () => {
    await assert.rejects(
      runVibeProfileCli([
        VibeProfileCommand.Launch,
        "--profile",
        tempProfile(),
        "--api-origin",
        API,
        "--web-origin",
        WEB,
      ]),
      NOT_SIGNED_IN_RE
    );
  });

  it("fails an unknown command before touching anything", async () => {
    await assert.rejects(runVibeProfileCli(["reset"]), UNKNOWN_COMMAND_RE);
  });
});
