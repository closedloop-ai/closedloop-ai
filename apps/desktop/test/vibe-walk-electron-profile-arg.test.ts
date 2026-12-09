import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { vibeProfileLaunchEnv } from "../scripts/vibe-profile/launch-env";
import { launchAuthenticatedDesktopApp } from "./e2e/helpers/authenticated-desktop-app";
import { MAIN_JS, USER_DATA_DIR_ARG } from "./e2e/helpers/desktop-app";

const SYNTHETIC_ELECTRON =
  "/synthetic/home/worktree/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron";
const SYNTHETIC_LOADER =
  "/synthetic/home/worktree/node_modules/playwright-core/lib/server/electron/loader.js";
const ORIGINS = {
  apiOrigin: "http://127.0.0.1:3002",
  webOrigin: "http://127.0.0.1:3000",
};
const STOPPED = "recorded the Electron arguments";
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

async function walkLaunchArgs(profile: string): Promise<string[]> {
  const homes = mkdtempSync(join(tmpdir(), "vibe-walk-arg-homes-"));
  dirs.push(homes);
  let recorded: string[] = [];
  const launch = launchAuthenticatedDesktopApp({
    userDataDir: profile,
    harnessHomesRoot: homes,
    appArgs: vibeProfileLaunchEnv(profile, ORIGINS, "darwin").args.filter(
      (arg) => !arg.startsWith(USER_DATA_DIR_ARG)
    ),
    launchElectron: ((options: { args?: string[] }) => {
      recorded = options.args ?? [];
      return Promise.reject(new Error(STOPPED));
    }) as never,
  });
  await launch.then(
    () => {
      throw new Error("the launch was meant to stop at the recorded arguments");
    },
    (error: unknown) => {
      if (!(error instanceof Error && error.message.includes(STOPPED))) {
        throw error;
      }
    }
  );
  return recorded;
}

function psLine(args: readonly string[]): string {
  return [
    SYNTHETIC_ELECTRON,
    "-r",
    SYNTHETIC_LOADER,
    "--inspect=0",
    "--remote-debugging-port=0",
    ...args,
  ].join(" ");
}

function hasWholeToken(line: string, token: string): boolean {
  return line.endsWith(token) || line.includes(`${token} `);
}

function tempProfile(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

describe("the walk's Electron command line carries the profile", () => {
  it.each([
    ["a profile path", "vibe-walk-profile-"],
    ["a profile path with a space", "vibe walk profile "],
  ])(
    "AC-2 passes %s as one --user-data-dir argument after the app entry, and the scan finds it in the ps line",
    async (_label, prefix) => {
      const profile = tempProfile(prefix);

      const args = await walkLaunchArgs(profile);

      expect(args).toContain(`${USER_DATA_DIR_ARG}${profile}`);
      expect(args.indexOf(`${USER_DATA_DIR_ARG}${profile}`)).toBeGreaterThan(
        args.indexOf(MAIN_JS)
      );
      expect(
        args.filter((arg) => arg.startsWith(USER_DATA_DIR_ARG))
      ).toHaveLength(1);
      expect(
        hasWholeToken(psLine(args), `${USER_DATA_DIR_ARG}${profile}`)
      ).toBe(true);
    }
  );

  it("AC-2 does not find another profile in the walk's ps line", async () => {
    const profile = tempProfile("vibe-walk-profile-");
    const other = tempProfile("vibe-walk-other-");

    const args = await walkLaunchArgs(profile);

    expect(hasWholeToken(psLine(args), `${USER_DATA_DIR_ARG}${other}`)).toBe(
      false
    );
  });

  it("AC-2 passes the walk's switches after the profile, including the mock keychain, in this order", async () => {
    const profile = tempProfile("vibe-walk-profile-");

    const args = await walkLaunchArgs(profile);

    expect(args.slice(args.indexOf(`${USER_DATA_DIR_ARG}${profile}`))).toEqual([
      `${USER_DATA_DIR_ARG}${profile}`,
      "--e2e-no-reveal",
      "--e2e-ephemeral-loopback-ports",
      "--e2e-feature-flag-assignment",
      "--e2e-ephemeral-loopback-ports",
      "--use-mock-keychain",
    ]);
  });
});
