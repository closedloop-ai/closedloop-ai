import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, test } from "vitest";
import { registerE2eFeatureFlagSeedIpcHandler } from "../src/main/ipc/e2e-feature-flag-seed-ipc.js";
import { readE2eFeatureFlagAssignment } from "../src/main/lifecycle/e2e-feature-flag-assignment.js";
import { DesktopFeatureFlagsIpcChannel } from "../src/shared/desktop-feature-flags-channel.js";
import {
  E2E_FEATURE_FLAG_ASSIGNMENT_ARG,
  E2E_FEATURE_FLAG_ASSIGNMENT_FILE,
} from "../src/shared/e2e-feature-flag-assignment-contract.js";
import { E2E_DESKTOP_FEATURE_FLAG_SEED } from "./e2e/helpers/e2e-desktop-settings-seed.js";
import {
  clearE2eFeatureFlagAssignment,
  mergeE2eFeatureFlagAssignment,
} from "./e2e/helpers/e2e-feature-flag-assignment-seed.js";

const HARNESS_ARGV = ["electron", ".", E2E_FEATURE_FLAG_ASSIGNMENT_ARG];
const SHIPPED_ARGV = ["electron", "."];
const SEEDED_KEY = "harnessSeededGate";
const TRUSTED_SENDER = { id: "trusted-renderer" };

const profiles: string[] = [];

afterEach(() => {
  for (const dir of profiles.splice(0)) {
    fs.rmSync(dir, { force: true, recursive: true });
  }
});

function seededProfile(flags: Record<string, boolean>): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "e2e-flag-assignment-"));
  profiles.push(dir);
  mergeE2eFeatureFlagAssignment(dir, flags);
  return dir;
}

test("the harness writer and the main-process reader agree end to end", () => {
  const userDataPath = seededProfile({ [SEEDED_KEY]: true });

  const assignment = readE2eFeatureFlagAssignment(HARNESS_ARGV, {
    isPackaged: false,
    userDataPath,
  });

  assert.equal(assignment?.resolved, true);
  assert.deepEqual(assignment?.flags, { [SEEDED_KEY]: true });
});

test("a per-spec seed layers onto the standard profile seed instead of replacing it", () => {
  const userDataPath = seededProfile(E2E_DESKTOP_FEATURE_FLAG_SEED);
  mergeE2eFeatureFlagAssignment(userDataPath, { [SEEDED_KEY]: true });

  const assignment = readE2eFeatureFlagAssignment(HARNESS_ARGV, {
    isPackaged: false,
    userDataPath,
  });

  assert.deepEqual(assignment?.flags, {
    ...E2E_DESKTOP_FEATURE_FLAG_SEED,
    [SEEDED_KEY]: true,
  });
});

test("a packaged build serves nothing, even with the argument and a valid seed", () => {
  const userDataPath = seededProfile({ [SEEDED_KEY]: true });

  assert.equal(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: true,
      userDataPath,
    }),
    null
  );
});

test("an unpackaged build without the launch argument serves nothing", () => {
  const userDataPath = seededProfile({ [SEEDED_KEY]: true });

  assert.equal(
    readE2eFeatureFlagAssignment(SHIPPED_ARGV, {
      isPackaged: false,
      userDataPath,
    }),
    null
  );
});

test("an ordinary launch profile with no seed file serves nothing", () => {
  const userDataPath = fs.mkdtempSync(
    path.join(os.tmpdir(), "e2e-flag-assignment-empty-")
  );
  profiles.push(userDataPath);

  assert.equal(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    }),
    null
  );
});

test("clearing the standard seed serves nothing, so the renderer falls through to the real path", () => {
  const userDataPath = seededProfile(E2E_DESKTOP_FEATURE_FLAG_SEED);

  clearE2eFeatureFlagAssignment(userDataPath);

  assert.equal(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    }),
    null
  );
});

test("a malformed or non-boolean seed serves nothing rather than a partial assignment", () => {
  const userDataPath = fs.mkdtempSync(
    path.join(os.tmpdir(), "e2e-flag-assignment-bad-")
  );
  profiles.push(userDataPath);
  const seedPath = path.join(userDataPath, E2E_FEATURE_FLAG_ASSIGNMENT_FILE);

  fs.writeFileSync(seedPath, "{not json", "utf8");
  assert.equal(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    }),
    null
  );

  fs.writeFileSync(
    seedPath,
    JSON.stringify({ flags: { [SEEDED_KEY]: "yes" } }),
    "utf8"
  );
  assert.equal(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    }),
    null
  );
});

test("the registered IPC handler serves the seed to the trusted renderer and refuses anyone else", () => {
  const userDataPath = seededProfile({ [SEEDED_KEY]: true });
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  let isPackaged = false;

  registerE2eFeatureFlagSeedIpcHandler(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: (sender) => sender === TRUSTED_SENDER,
      isPackaged: () => isPackaged,
      getArgv: () => HARNESS_ARGV,
      getUserDataPath: () => userDataPath,
    }
  );

  const handler = handlers.get(DesktopFeatureFlagsIpcChannel.GetE2eSeed);
  assert.ok(handler);

  const served = handler({ sender: TRUSTED_SENDER }) as {
    flags: Record<string, boolean>;
  } | null;
  assert.deepEqual(served?.flags, { [SEEDED_KEY]: true });

  assert.equal(handler({ sender: { id: "other-window" } }), null);

  isPackaged = true;
  assert.equal(handler({ sender: TRUSTED_SENDER }), null);
});

test("a packaged build is refused by the handler before it inspects launch or profile state", () => {
  const userDataPath = seededProfile({ [SEEDED_KEY]: true });
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  let argvReads = 0;
  let userDataPathReads = 0;

  registerE2eFeatureFlagSeedIpcHandler(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: (sender) => sender === TRUSTED_SENDER,
      isPackaged: () => true,
      getArgv: () => {
        argvReads += 1;
        return HARNESS_ARGV;
      },
      getUserDataPath: () => {
        userDataPathReads += 1;
        return userDataPath;
      },
    }
  );
  const handler = handlers.get(DesktopFeatureFlagsIpcChannel.GetE2eSeed);
  assert.ok(handler);

  assert.equal(handler({ sender: TRUSTED_SENDER }), null);

  assert.equal(argvReads, 0);
  assert.equal(userDataPathReads, 0);
});

test("the writer merges over a malformed prior seed instead of throwing in beforeLaunch", () => {
  const userDataPath = fs.mkdtempSync(
    path.join(os.tmpdir(), "e2e-flag-assignment-writer-bad-")
  );
  profiles.push(userDataPath);
  const seedPath = path.join(userDataPath, E2E_FEATURE_FLAG_ASSIGNMENT_FILE);
  fs.writeFileSync(seedPath, '{"flags": {"agents": tr', "utf8");

  mergeE2eFeatureFlagAssignment(userDataPath, { [SEEDED_KEY]: true });

  assert.deepEqual(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    })?.flags,
    { [SEEDED_KEY]: true }
  );
});

test("the writer drops a non-boolean prior verdict rather than layering it forward", () => {
  const userDataPath = fs.mkdtempSync(
    path.join(os.tmpdir(), "e2e-flag-assignment-writer-nonbool-")
  );
  profiles.push(userDataPath);
  fs.writeFileSync(
    path.join(userDataPath, E2E_FEATURE_FLAG_ASSIGNMENT_FILE),
    JSON.stringify({ flags: { staleGate: "yes" } }),
    "utf8"
  );

  mergeE2eFeatureFlagAssignment(userDataPath, { [SEEDED_KEY]: true });

  assert.deepEqual(
    readE2eFeatureFlagAssignment(HARNESS_ARGV, {
      isPackaged: false,
      userDataPath,
    })?.flags,
    { [SEEDED_KEY]: true }
  );
});
