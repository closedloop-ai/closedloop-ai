import assert from "node:assert/strict";
import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, test } from "vitest";
import {
  type BinaryPathPatch,
  registerBinaryPathsIpcHandlers,
} from "../src/main/ipc/binary-paths-ipc.js";
import { BinaryPathsIpcChannel } from "../src/shared/binary-paths-ipc-channel.js";
import {
  type BinaryResolveSource,
  CLI_BINARY_TOOLS,
  LEGACY_CLI_BINARY_TOOLS,
} from "../src/shared/cli-binary-tools.js";

type IpcHandler = (event: unknown, payload?: unknown) => unknown;

type DetectedTool = {
  name: string;
  override: string | null;
  resolvedPath: string | null;
  source: BinaryResolveSource;
};

type RegistrarResult = {
  applied: BinaryPathPatch[];
  handlers: Map<string, IpcHandler>;
};

const UNTRUSTED_SENDER_ERROR = /untrusted sender/;

const OVERRIDE_SOURCE: BinaryResolveSource = "override";
const OVERRIDE_INVALID_SOURCE: BinaryResolveSource = "override_invalid";

const EXECUTABLE_TOOL = CLI_BINARY_TOOLS[0];
const LEGACY_TOOL = LEGACY_CLI_BINARY_TOOLS[0];

const UNPATCHED_TOOL = CLI_BINARY_TOOLS[1];

const STORED_OVERRIDE_PATH = "/opt/symphony-test/bin/tool";
const UNPATCHED_OVERRIDE_PATH = "/opt/symphony-test/bin/other-tool";
const LEGACY_OVERRIDE_PATH = "/opt/symphony-test/bin/legacy-tool";

const tempDirs: string[] = [];

afterAll(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

async function makeBinDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss5302-binary-paths-"));
  tempDirs.push(dir);
  return dir;
}

function registerHandlers(options: {
  binaryPaths?: Record<string, string>;
  isTrustedSender?: (sender: unknown) => boolean;
}): RegistrarResult {
  const handlers = new Map<string, IpcHandler>();
  const applied: BinaryPathPatch[] = [];
  const binaryPaths = options.binaryPaths ?? {};
  registerBinaryPathsIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: options.isTrustedSender ?? (() => true),
      getBinaryPaths: () => binaryPaths,
      applyBinaryPathPatch: (patch) => {
        applied.push(patch);
        return binaryPaths;
      },
    }
  );
  return { applied, handlers };
}

async function makeExecutable(dir: string, name: string): Promise<string> {
  const target = path.join(dir, name);
  await writeFile(target, "#!/bin/sh\nexit 0\n");
  await chmod(target, 0o755);
  return target;
}

describe("binary paths IPC registrar", () => {
  test("registers exactly the binary-paths channels", () => {
    const { handlers } = registerHandlers({});

    assert.deepEqual(
      [...handlers.keys()].sort(),
      [...Object.values(BinaryPathsIpcChannel)].sort()
    );
  });

  test("GetBinaryPaths serves the current override map", () => {
    const stored = {
      [EXECUTABLE_TOOL]: STORED_OVERRIDE_PATH,
      [LEGACY_TOOL]: LEGACY_OVERRIDE_PATH,
    };
    const { handlers } = registerHandlers({ binaryPaths: stored });

    assert.deepEqual(
      handlers.get(BinaryPathsIpcChannel.GetBinaryPaths)?.(null),
      { [EXECUTABLE_TOOL]: STORED_OVERRIDE_PATH }
    );
  });

  test("PatchBinaryPaths forwards a trusted patch and returns the new map", () => {
    const stored = {
      [EXECUTABLE_TOOL]: STORED_OVERRIDE_PATH,
      [LEGACY_TOOL]: LEGACY_OVERRIDE_PATH,
      [UNPATCHED_TOOL]: UNPATCHED_OVERRIDE_PATH,
    };
    const patch = { [EXECUTABLE_TOOL]: STORED_OVERRIDE_PATH };
    const { applied, handlers } = registerHandlers({ binaryPaths: stored });

    const result = handlers.get(BinaryPathsIpcChannel.PatchBinaryPaths)?.(
      { sender: {} },
      patch
    );

    assert.deepEqual(applied, [patch]);
    assert.deepEqual(result, {
      [EXECUTABLE_TOOL]: STORED_OVERRIDE_PATH,
      [UNPATCHED_TOOL]: UNPATCHED_OVERRIDE_PATH,
    });
    assert.notDeepEqual(result, patch);
  });

  test("PatchBinaryPaths rejects an untrusted sender before persisting", () => {
    const { applied, handlers } = registerHandlers({
      isTrustedSender: () => false,
    });
    const patchHandler = handlers.get(BinaryPathsIpcChannel.PatchBinaryPaths);

    assert.throws(
      () => patchHandler?.({ sender: {} }, { [EXECUTABLE_TOOL]: "/tmp/evil" }),
      UNTRUSTED_SENDER_ERROR
    );
    assert.deepEqual(applied, []);
  });

  test("DetectCliTools serves exactly the canonical CLI tool list", {
    timeout: 10_000,
  }, async () => {
    const binDir = await makeBinDir();
    const realBinary = await makeExecutable(binDir, EXECUTABLE_TOOL);
    const missingBinary = path.join(binDir, "not-installed-here");
    const binaryPaths = Object.fromEntries(
      CLI_BINARY_TOOLS.map((name) => [
        name,
        name === EXECUTABLE_TOOL ? realBinary : missingBinary,
      ])
    );
    const { handlers } = registerHandlers({ binaryPaths });

    const detected = (await handlers.get(
      BinaryPathsIpcChannel.DetectCliTools
    )?.(null)) as Record<string, DetectedTool>;

    assert.deepEqual(Object.keys(detected), [...CLI_BINARY_TOOLS]);
    assert.deepEqual(detected[EXECUTABLE_TOOL], {
      name: EXECUTABLE_TOOL,
      override: realBinary,
      resolvedPath: realBinary,
      source: OVERRIDE_SOURCE,
    });
    for (const name of CLI_BINARY_TOOLS) {
      if (name === EXECUTABLE_TOOL) {
        continue;
      }
      assert.deepEqual(detected[name], {
        name,
        override: missingBinary,
        resolvedPath: missingBinary,
        source: OVERRIDE_INVALID_SOURCE,
      });
    }
  });

  test("DetectCliTools is not gated on sender trust", {
    timeout: 10_000,
  }, async () => {
    const binDir = await makeBinDir();
    const realBinary = await makeExecutable(binDir, EXECUTABLE_TOOL);
    const binaryPaths = Object.fromEntries(
      CLI_BINARY_TOOLS.map((name) => [name, realBinary])
    );
    const { handlers } = registerHandlers({
      binaryPaths,
      isTrustedSender: () => false,
    });

    const detected = (await handlers.get(
      BinaryPathsIpcChannel.DetectCliTools
    )?.({ sender: {} })) as Record<string, DetectedTool>;

    assert.deepEqual(Object.keys(detected), [...CLI_BINARY_TOOLS]);
    assert.equal(detected[EXECUTABLE_TOOL].source, OVERRIDE_SOURCE);
  });
});
