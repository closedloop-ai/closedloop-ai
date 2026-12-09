import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterAll, afterEach, beforeAll, describe, it } from "vitest";
import type { DesktopOnboardingState } from "../src/main/onboarding/onboarding-state.js";
import { createSessionAnalysisConsentGate } from "../src/main/onboarding/session-analysis-consent-gate.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import type { ApiKeyStore } from "../src/main/settings/api-key-store.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { OnboardingIpcChannel } from "../src/shared/onboarding-ipc-channel.js";
import { hasRecordedSyncConsent } from "../src/shared/sync-consent.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";

const TRUSTED_SENDER = { id: "trusted-renderer" };
const UNTRUSTED_SENDER = { id: "secondary-renderer" };
const ORG = "org_acme";
const OTHER_ORG = "org_globex";

type OnboardingIpcModule = typeof import("../src/main/ipc/onboarding-ipc.js");
type IpcInvokeListener = (event: unknown, ...args: unknown[]) => unknown;

describe("the Welcome Start analysis agreement", () => {
  let electronMock: ElectronModuleMock;
  let onboardingIpc: OnboardingIpcModule;
  const storeDirs: string[] = [];

  beforeAll(async () => {
    electronMock = registerElectronModuleMock();
    onboardingIpc = await import("../src/main/ipc/onboarding-ipc.js");
  });

  afterAll(() => {
    electronMock.deregister();
  });

  afterEach(() => {
    for (const dir of storeDirs.splice(0)) {
      rmSync(dir, { force: true, recursive: true });
    }
  });

  function freshStoreDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "iss-10890-analysis-agreement-"));
    storeDirs.push(dir);
    return dir;
  }

  function launch(storeDir: string) {
    const settingsStore = new SettingsStore({ cwd: storeDir });
    let starts = 0;
    let sessionOrganizationId: string | null = ORG;
    const gate = createSessionAnalysisConsentGate({
      isGoldenMode: () => false,
      isShuttingDown: () => false,
      logWarning: () => undefined,
      settings: () => settingsStore,
    });
    gate.startCollectorsWhenAgreed({
      startCollectors: () => {
        starts += 1;
      },
    });
    const handlers = new Map<string, IpcInvokeListener>();
    onboardingIpc.registerOnboardingIpcHandlers(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
      },
      {
        apiKeyStore: {} as ApiKeyStore,
        applyBinaryPathPatch: () => undefined,
        applyDataSyncLevel: (level) => settingsStore.setDataSyncLevel(level),
        cancelManagedOnboardingForUserChange: () => undefined,
        getOnboardingState: () => ({}) as DesktopOnboardingState,
        getSessionOrganizationId: () => sessionOrganizationId,
        isTrustedSender: (sender) => sender === TRUSTED_SENDER,
        onSessionAnalysisAgreed: () => gate.reconcile(),
        persistActiveProfileKey: () => undefined,
        restartCloudRegistration: () => undefined,
        settingsStore,
        startDeviceOnboarding: () =>
          Promise.resolve({ status: "approved" as const }),
        warmTelemetryOrgIdentity: () => undefined,
      }
    );
    const invoke = (sender: unknown, channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      if (!handler) {
        throw new Error(`no handler registered for ${channel}`);
      }
      return handler({ sender }, ...args);
    };
    const desktopApi = createDesktopApi({
      invoke: (channel: string, ...args: unknown[]) =>
        Promise.resolve(invoke(TRUSTED_SENDER, channel, ...args)),
      on: () => undefined,
      removeListener: () => undefined,
      send: () => undefined,
    });
    return {
      desktopApi,
      invoke,
      settingsStore,
      signInto: (organizationId: string) => {
        sessionOrganizationId = organizationId;
      },
      startsAfterFlush: async () => {
        await Promise.resolve();
        await Promise.resolve();
        return starts;
      },
    };
  }

  it("starts a fresh install's parked boot import once Start is recorded", async () => {
    const app = launch(freshStoreDir());
    assert.equal(app.settingsStore.hasSyncObservabilityTierBeenSet(), true);
    assert.equal(app.settingsStore.getSyncObservabilityTier(), null);
    assert.equal(await app.startsAfterFlush(), 0);

    assert.deepEqual(await app.desktopApi.recordSessionAnalysisAgreement(), {
      ok: true,
    });

    assert.equal(await app.startsAfterFlush(), 1);
    assert.equal(app.settingsStore.getSessionAnalysisAgreed(), true);
    assert.equal(app.settingsStore.getSyncObservabilityTier(), null);
    assert.equal(
      hasRecordedSyncConsent(app.settingsStore.getSyncConsentRecord(), null),
      false
    );
  });

  it("releases the next launch's boot import without asking again", async () => {
    const storeDir = freshStoreDir();
    await launch(storeDir).desktopApi.recordSessionAnalysisAgreement();

    assert.equal(await launch(storeDir).startsAfterFlush(), 1);
  });

  it("refuses an untrusted sender and records nothing", async () => {
    const app = launch(freshStoreDir());

    assert.throws(() =>
      app.invoke(
        UNTRUSTED_SENDER,
        OnboardingIpcChannel.RecordSessionAnalysisAgreement
      )
    );

    assert.equal(app.settingsStore.getSessionAnalysisAgreed(), false);
    assert.equal(await app.startsAfterFlush(), 0);
  });

  it("keeps the agreement through an organization rebind of the sync answer", async () => {
    const app = launch(freshStoreDir());
    await app.desktopApi.recordSessionAnalysisAgreement();
    await app.desktopApi.recordSyncConsent({
      level: DataSyncLevel.Full,
      organizationId: ORG,
    });

    app.signInto(OTHER_ORG);
    await app.desktopApi.recordSyncConsent({
      level: DataSyncLevel.Off,
      organizationId: OTHER_ORG,
    });

    assert.equal(app.settingsStore.getSyncConsentOrganizationId(), OTHER_ORG);
    assert.equal(app.settingsStore.getSessionAnalysisAgreed(), true);
  });
});
