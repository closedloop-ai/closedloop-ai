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
import { createSessionAnalysisConsentGate } from "../src/main/onboarding/session-analysis-consent-gate.js";
import { READY_AGENT_MONITOR_RUNTIME_STATUS } from "../src/shared/agent-monitor-status.js";
import {
  installCaptureCoreNodeBootEnv,
  writeClaudeFixtureTranscript,
} from "./helpers/capture-core-node-boot-env.js";
import { forkSourceWorker } from "./helpers/node-utility-process-test-fork.js";

const BOOT_TIMEOUT_MS = 120_000;
const SESSION_ID = "iss13452-core-session";

const ROOT = mkdtempSync(path.join(tmpdir(), "iss13452-capture-core-"));
let restoreEnv: () => void = () => undefined;

beforeAll(() => {
  restoreEnv = installCaptureCoreNodeBootEnv(ROOT);
  writeClaudeFixtureTranscript(path.join(ROOT, "home"), SESSION_ID);
});

afterAll(() => {
  restoreEnv();
  rmSync(ROOT, { recursive: true, force: true });
});

describe("capture core under plain Node (ISS-13452)", () => {
  test(
    "opens the store, holds the import until consent, then imports the fixture transcript",
    async () => {
      let agreed = false;
      const ipc: { context: AgentCaptureIpcContext | null } = { context: null };
      let resolveImportComplete: () => void = () => undefined;
      const importComplete = new Promise<void>((resolve) => {
        resolveImportComplete = resolve;
      });
      const setRuntimeStatus = vi.fn();
      const onTerminalFailure = vi.fn();
      const core: AgentCaptureCore = await createAgentCaptureCore(
        {
          getWindow: () => null,
          onTerminalFailure,
          setAgentMonitorRuntimeStatus: setRuntimeStatus,
          onInitialCollectorImportComplete: () => resolveImportComplete(),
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

      try {
        const registered = ipc.context;
        assert.ok(
          registered,
          "the core registers its IPC context once the store is open"
        );
        const agentDatabase = await registered.getAgentDatabase();
        assert.deepEqual(
          [...(await agentDatabase.listExistingSessionIds())],
          []
        );

        const consent = createSessionAnalysisConsentGate({
          isGoldenMode: () => false,
          isShuttingDown: () => false,
          logWarning: () => undefined,
          settings: () => ({
            getSessionAnalysisAgreed: () => agreed,
            getSyncConsentRecord: () => ({
              tier: null,
              organizationId: null,
              bound: false,
            }),
            hasSyncObservabilityTierBeenSet: () => true,
          }),
        });
        const startCollectors = vi.fn(() => core.startCollectors());
        consent.startCollectorsWhenAgreed({ startCollectors });

        await new Promise<void>((resolve) => setImmediate(resolve));
        assert.equal(startCollectors.mock.calls.length, 0);
        assert.deepEqual(
          [...(await agentDatabase.listExistingSessionIds())],
          []
        );
        const held = core.getIngestProgress();
        assert.deepEqual(
          { total: held.total, processed: held.processed },
          { total: 0, processed: 0 },
          "no source is enumerated before consent"
        );

        agreed = true;
        consent.reconcile();
        await importComplete;

        assert.equal(startCollectors.mock.calls.length, 1);
        assert.equal(core.getIngestProgress().processed, 1);
        assert.deepEqual(
          [...(await agentDatabase.listExistingSessionIds())],
          [SESSION_ID]
        );
        assert.equal(onTerminalFailure.mock.calls.length, 0);
        assert.equal(
          setRuntimeStatus.mock.calls.some(
            ([status]) => status !== READY_AGENT_MONITOR_RUNTIME_STATUS
          ),
          false
        );
      } finally {
        await core.stop();
        core.beginClosing();
        await core.close();
      }
      assert.equal(ipc.context, null, "close unregisters the host IPC");
    },
    BOOT_TIMEOUT_MS
  );
});
