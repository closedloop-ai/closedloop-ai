import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, test, vi } from "vitest";
import {
  type AgentCaptureCore,
  type AgentCaptureIpcContext,
  createAgentCaptureCore,
} from "../src/main/dashboard/agent-capture-core.js";
import {
  installCaptureCoreNodeBootEnv,
  writeClaudeFixtureTranscript,
} from "./helpers/capture-core-node-boot-env.js";
import { forkSourceWorker } from "./helpers/node-utility-process-test-fork.js";

const BOOT_TIMEOUT_MS = 120_000;
const SESSION_ID = "iss14203-core-session";

const ROOT = mkdtempSync(path.join(tmpdir(), "iss14203-capture-hold-"));
let restoreEnv: () => void = () => undefined;

beforeAll(() => {
  restoreEnv = installCaptureCoreNodeBootEnv(ROOT);
  writeClaudeFixtureTranscript(path.join(ROOT, "home"), SESSION_ID);
});

afterAll(() => {
  restoreEnv();
  rmSync(ROOT, { recursive: true, force: true });
});

describe("capture core collection hold (ISS-14203)", () => {
  test(
    "a hold toggled before the first start never starts collectors; the start imports; a closed core ignores restarts",
    async () => {
      const ipc: { context: AgentCaptureIpcContext | null } = { context: null };
      let importCompletions = 0;
      let resolveImportComplete: () => void = () => undefined;
      const importComplete = new Promise<void>((resolve) => {
        resolveImportComplete = resolve;
      });
      const core: AgentCaptureCore = await createAgentCaptureCore(
        {
          getWindow: () => null,
          onTerminalFailure: vi.fn(),
          setAgentMonitorRuntimeStatus: vi.fn(),
          onInitialCollectorImportComplete: () => {
            importCompletions += 1;
            resolveImportComplete();
          },
        },
        {
          userDataPath: path.join(ROOT, "user-data"),
          isPackaged: false,
          forkUtilityProcess: (modulePath, args, options) =>
            forkSourceWorker(modulePath, args, options),
          ipcRegistrar: {
            register: (context) => {
              ipc.context = context;
            },
            unregister: () => {
              ipc.context = null;
            },
          },
        }
      );

      let closed = false;
      try {
        const registered = ipc.context;
        assert.ok(registered);
        const agentDatabase = await registered.getAgentDatabase();

        await core.setCollectionHeld(true);
        await core.setCollectionHeld(true);
        await core.setCollectionHeld(false);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(
          core.getIngestProgress().total,
          0,
          "no source is enumerated before startCollectors"
        );
        assert.equal(importCompletions, 0);

        core.startCollectors();
        await importComplete;
        assert.deepEqual(
          [...(await agentDatabase.listExistingSessionIds())],
          [SESSION_ID]
        );

        await core.stop();
        await core.stop();
        core.beginClosing();
        await core.close();
        closed = true;

        core.startCollectors();
        await core.restartCollectors();
        await core.setCollectionHeld(true);
        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(importCompletions, 1);
        assert.equal(ipc.context, null, "close unregisters the host IPC");
      } finally {
        if (!closed) {
          await core.stop();
          core.beginClosing();
          await core.close();
        }
      }
    },
    BOOT_TIMEOUT_MS
  );
});
