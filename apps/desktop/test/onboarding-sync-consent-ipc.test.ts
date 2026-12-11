import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterAll, beforeAll, describe, test } from "vitest";
import {
  applySyncConsent,
  readSyncConsentRecord,
  type SyncConsentApplyDeps,
} from "../src/main/ipc/sync-consent-apply.js";
import type { DesktopOnboardingState } from "../src/main/onboarding/onboarding-state.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import type { ApiKeyStore } from "../src/main/settings/api-key-store.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import type { SyncObservabilityTier } from "../src/shared/contracts.js";
import { OnboardingIpcChannel } from "../src/shared/onboarding-ipc-channel.js";
import { hasRecordedSyncConsent } from "../src/shared/sync-consent.js";
import {
  type ElectronModuleMock,
  registerElectronModuleMock,
} from "./helpers/electron-module-mock.js";

const ORG = "org_acme";
const OTHER_ORG = "org_globex";

type Recorded = {
  appliedLevels: DataSyncLevel[];
  consentOrgWrites: (string | null)[];
  tierChangedCalls: number;
  writeOrder: ("clear" | "org" | "level")[];
};

function makeDeps(
  seed: {
    tier?: SyncObservabilityTier | null;
    consentOrganizationId?: string | null;
    bound?: boolean;
    sessionOrganizationId?: string | null;
    applyThrows?: boolean;
  } = {}
): { deps: SyncConsentApplyDeps; recorded: Recorded } {
  const recorded: Recorded = {
    appliedLevels: [],
    consentOrgWrites: [],
    tierChangedCalls: 0,
    writeOrder: [],
  };
  let tier = seed.tier ?? null;
  let consentOrganizationId = seed.consentOrganizationId ?? null;
  let bound = seed.bound ?? false;

  const sessionOrganizationId =
    seed.sessionOrganizationId === undefined ? ORG : seed.sessionOrganizationId;

  const deps: SyncConsentApplyDeps = {
    getSessionOrganizationId: () => sessionOrganizationId,
    applyDataSyncLevel: (level) => {
      if (seed.applyThrows) {
        throw new Error("settings write failed");
      }
      recorded.appliedLevels.push(level);
      recorded.writeOrder.push("level");
      tier = level === DataSyncLevel.Off ? "local" : "metadata";
    },
    clearSyncObservabilityTier: () => {
      tier = null;
      recorded.writeOrder.push("clear");
    },
    getSyncConsentOrganizationId: () => consentOrganizationId,
    getSyncObservabilityTier: () => tier,
    hasSyncConsentOrganizationBinding: () => bound,
    onSyncObservabilityTierChanged: () => {
      recorded.tierChangedCalls += 1;
    },
    setSyncConsentOrganizationId: (value) => {
      consentOrganizationId = value;
      bound = true;
      recorded.consentOrgWrites.push(value);
      recorded.writeOrder.push("org");
    },
  };

  return { deps, recorded };
}

test("the read reports an unanswered device as a null tier", () => {
  const { deps } = makeDeps();
  assert.deepEqual(readSyncConsentRecord(deps), {
    tier: null,
    organizationId: null,
    bound: false,
  });
});

test("the read reports a recorded answer with its org", () => {
  const { deps } = makeDeps({
    tier: "full",
    consentOrganizationId: ORG,
    bound: true,
  });
  assert.deepEqual(readSyncConsentRecord(deps), {
    tier: "full",
    organizationId: ORG,
    bound: true,
  });
});

test("the write routes the level through the consolidated setter", () => {
  const { deps, recorded } = makeDeps();
  const result = applySyncConsent(deps, {
    level: DataSyncLevel.Full,
    organizationId: ORG,
  });
  assert.deepEqual(
    recorded.appliedLevels,
    [DataSyncLevel.Full],
    "the level must go through applyDataSyncLevel, not a tier write"
  );
  assert.deepEqual(recorded.consentOrgWrites, [ORG]);
  assert.equal(recorded.tierChangedCalls, 1, "a suppressed lane is kicked");
  assert.deepEqual(result, { level: DataSyncLevel.Full, organizationId: ORG });
});

test("a write then a read leaves the device answered", () => {
  const { deps } = makeDeps();
  applySyncConsent(deps, {
    level: DataSyncLevel.Metadata,
    organizationId: ORG,
  });
  assert.deepEqual(readSyncConsentRecord(deps), {
    tier: "metadata",
    organizationId: ORG,
    bound: true,
  });
});

test("an absent organizationId in the payload is accepted and ignored", () => {
  const { deps, recorded } = makeDeps({ sessionOrganizationId: ORG });
  const result = applySyncConsent(deps, { level: DataSyncLevel.Metadata });
  assert.deepEqual(recorded.consentOrgWrites, [ORG]);
  assert.equal(result.organizationId, ORG);
});

test("an explicit null organizationId in the payload does not blank the binding", () => {
  const { deps, recorded } = makeDeps({ sessionOrganizationId: ORG });
  applySyncConsent(deps, { level: DataSyncLevel.Off, organizationId: null });
  assert.deepEqual(recorded.consentOrgWrites, [ORG]);
});

test("the write rejects an out-of-contract level and persists nothing", () => {
  const { deps, recorded } = makeDeps();
  assert.throws(() =>
    applySyncConsent(deps, { level: "everything", organizationId: ORG })
  );
  assert.deepEqual(recorded.appliedLevels, []);
  assert.deepEqual(
    recorded.consentOrgWrites,
    [],
    "no org may be bound to a level that was never applied"
  );
});

test("the write rejects a non-object payload", () => {
  const { deps, recorded } = makeDeps();
  assert.throws(() => applySyncConsent(deps, "full"));
  assert.deepEqual(recorded.appliedLevels, []);
});

test("choosing Off is applied as a real answer, not a no-op", () => {
  const { deps, recorded } = makeDeps();
  applySyncConsent(deps, { level: DataSyncLevel.Off, organizationId: ORG });
  assert.deepEqual(recorded.appliedLevels, [DataSyncLevel.Off]);
  assert.equal(
    readSyncConsentRecord(deps).tier,
    "local",
    "Off derives a tier, which is what keeps it distinct from never-asked"
  );
});

test("the org binding is written BEFORE the level, so a crash re-asks", () => {
  const { deps, recorded } = makeDeps();
  applySyncConsent(deps, { level: DataSyncLevel.Full, organizationId: ORG });
  assert.deepEqual(recorded.writeOrder, ["org", "level"]);
});

test("a recorded null org is BOUND, not mistaken for a legacy record", () => {
  const { deps } = makeDeps({ sessionOrganizationId: null });
  applySyncConsent(deps, { level: DataSyncLevel.Full });
  const record = readSyncConsentRecord(deps);
  assert.equal(record.organizationId, null);
  assert.equal(
    record.bound,
    true,
    "a personal-account answer must not read as pre-ISS-5489 legacy consent"
  );
});

test("binds the org from the SESSION, not from the renderer payload", () => {
  const { deps, recorded } = makeDeps({ sessionOrganizationId: ORG });
  applySyncConsent(deps, {
    level: DataSyncLevel.Full,
    organizationId: "org_from_a_stale_renderer",
  });
  assert.deepEqual(recorded.consentOrgWrites, [ORG]);
});

test("records a null org when the session has none", () => {
  const { deps, recorded } = makeDeps({ sessionOrganizationId: null });
  applySyncConsent(deps, { level: DataSyncLevel.Full, organizationId: ORG });
  assert.deepEqual(recorded.consentOrgWrites, [null]);
});

test("re-binding to a different org clears the old tier FIRST", () => {
  const { deps, recorded } = makeDeps({
    tier: "full",
    consentOrganizationId: ORG,
    bound: true,
    sessionOrganizationId: OTHER_ORG,
  });

  applySyncConsent(deps, { level: DataSyncLevel.Off });

  assert.deepEqual(recorded.writeOrder, ["clear", "org", "level"]);
});

test("a crash mid re-bind leaves the new org un-consented, not inheriting", () => {
  const { deps } = makeDeps({
    tier: "full",
    consentOrganizationId: ORG,
    bound: true,
    sessionOrganizationId: OTHER_ORG,
    applyThrows: true,
  });

  assert.throws(() => applySyncConsent(deps, { level: DataSyncLevel.Off }));

  assert.equal(
    hasRecordedSyncConsent(readSyncConsentRecord(deps), OTHER_ORG),
    false,
    "the new org must not inherit the previous org's tier"
  );
});

test("the first answer does NOT clear, so a legacy tier is not dropped", () => {
  const { deps, recorded } = makeDeps({ tier: "metadata", bound: false });
  applySyncConsent(deps, { level: DataSyncLevel.Full });
  assert.deepEqual(recorded.writeOrder, ["org", "level"]);
});

test("re-answering for the SAME org does not clear", () => {
  const { deps, recorded } = makeDeps({
    tier: "metadata",
    consentOrganizationId: ORG,
    bound: true,
    sessionOrganizationId: ORG,
  });
  applySyncConsent(deps, { level: DataSyncLevel.Full });
  assert.deepEqual(recorded.writeOrder, ["org", "level"]);
});

const WRITE_PATHS = [
  {
    channel: "RecordSyncConsent",
    name: "the takeover's answer",
    payload: { level: DataSyncLevel.Full, organizationId: ORG },
  },
  {
    channel: "SetDataSyncLevel",
    name: "the Settings level setter",
    payload: DataSyncLevel.Full,
  },
  {
    channel: "SetSyncObservabilityTier",
    name: "the legacy tier alias",
    payload: "full",
  },
] as const;

const LEGACY_TIER_LEVELS: ReadonlyArray<
  readonly [SyncObservabilityTier, DataSyncLevel]
> = [
  ["local", DataSyncLevel.Off],
  ["metadata", DataSyncLevel.Metadata],
  ["full", DataSyncLevel.Full],
];

describe("the post-write consent broadcast", () => {
  let electronMock: ElectronModuleMock;
  let onboardingIpc: OnboardingIpcModule;

  beforeAll(async () => {
    electronMock = registerElectronModuleMock();
    onboardingIpc = await import("../src/main/ipc/onboarding-ipc.js");
  });

  afterAll(() => {
    electronMock.deregister();
  });

  function makeHarness({ withWindow = true }: { withWindow?: boolean } = {}) {
    const storeDir = mkdtempSync(join(tmpdir(), "iss-5489-consent-ipc-"));
    writeFileSync(
      join(storeDir, `${SETTINGS_STORE_NAME}.json`),
      JSON.stringify({ dataSyncLevel: "metadata", syncObservabilityTier: null })
    );
    const settingsStore = new SettingsStore({
      cwd: storeDir,
      name: SETTINGS_STORE_NAME,
    });
    const sends: RendererSend[] = [];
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
        getSessionOrganizationId: () => ORG,
        isTrustedSender: () => true,
        onSessionAnalysisAgreed: () => undefined,
        persistActiveProfileKey: () => undefined,
        restartCloudRegistration: () => undefined,
        ...(withWindow
          ? {
              sendToRenderer: (channel: string, ...args: unknown[]) => {
                sends.push({ args, channel });
              },
            }
          : {}),
        settingsStore,
        startDeviceOnboarding: () =>
          Promise.resolve({ status: "approved" as const }),
        warmTelemetryOrgIdentity: () => undefined,
      }
    );

    return {
      dispose: () => rmSync(storeDir, { force: true, recursive: true }),
      handlers,
      sends,
      settingsStore,
    };
  }

  type Harness = ReturnType<typeof makeHarness>;

  function invoke(harness: Harness, channel: string, payload?: unknown) {
    const handler = harness.handlers.get(channel);
    if (!handler) {
      throw new Error(`no handler registered for ${channel}`);
    }
    return handler({ sender: "renderer" }, payload);
  }

  function consentSends(harness: Harness): RendererSend[] {
    return harness.sends.filter(
      (send) =>
        send.channel === onboardingIpc.DESKTOP_SYNC_CONSENT_CHANGED_CHANNEL
    );
  }

  for (const write of WRITE_PATHS) {
    test(`${write.name} pushes the committed record to the renderer`, () => {
      const harness = makeHarness();
      try {
        assert.equal(harness.settingsStore.getSyncObservabilityTier(), null);

        invoke(harness, OnboardingIpcChannel[write.channel], write.payload);

        const pushed = consentSends(harness);
        assert.equal(
          pushed.length,
          1,
          "every renderer-originated consent write must broadcast exactly once"
        );
        assert.deepEqual(pushed[0].args, [
          { tier: "full", organizationId: ORG, bound: true },
        ]);
        assert.deepEqual(
          pushed[0].args,
          [harness.settingsStore.getSyncConsentRecord()],
          "the broadcast must be the committed store record"
        );
      } finally {
        harness.dispose();
      }
    });
  }

  for (const [tier, expectedLevel] of LEGACY_TIER_LEVELS) {
    test(`the legacy ${tier} tier alias persists ${expectedLevel}`, () => {
      const harness = makeHarness();
      try {
        const result = invoke(
          harness,
          OnboardingIpcChannel.SetSyncObservabilityTier,
          tier
        );

        assert.deepEqual(result, { tier });
        assert.equal(harness.settingsStore.getDataSyncLevel(), expectedLevel);
        assert.deepEqual(harness.settingsStore.getSyncConsentRecord(), {
          tier,
          organizationId: ORG,
          bound: true,
        });
      } finally {
        harness.dispose();
      }
    });
  }

  test("the takeover's push carries the org main bound, not the payload's", () => {
    const harness = makeHarness();
    try {
      invoke(harness, OnboardingIpcChannel.RecordSyncConsent, {
        level: DataSyncLevel.Full,
        organizationId: "org_from_a_stale_renderer",
      });

      assert.deepEqual(consentSends(harness)[0].args, [
        { tier: "full", organizationId: ORG, bound: true },
      ]);
    } finally {
      harness.dispose();
    }
  });

  test("a rejected write pushes nothing", () => {
    const harness = makeHarness();
    try {
      assert.throws(() =>
        invoke(harness, OnboardingIpcChannel.SetDataSyncLevel, "everything")
      );
      assert.deepEqual(consentSends(harness), []);
    } finally {
      harness.dispose();
    }
  });

  test("the preload subscribes to the channel main broadcasts on", () => {
    const subscribed: string[] = [];
    const api = createDesktopApi({
      invoke: () => Promise.resolve(),
      on: (channel: string) => {
        subscribed.push(channel);
      },
      removeListener: () => undefined,
      send: () => undefined,
    });

    api.onSyncConsentRecordChanged(() => undefined);

    assert.deepEqual(subscribed, [
      onboardingIpc.DESKTOP_SYNC_CONSENT_CHANGED_CHANNEL,
    ]);
  });

  test("a composition root with no renderer window still writes", () => {
    const harness = makeHarness({ withWindow: false });
    try {
      invoke(
        harness,
        OnboardingIpcChannel.SetDataSyncLevel,
        DataSyncLevel.Full
      );
      assert.equal(harness.settingsStore.getSyncObservabilityTier(), "full");
      assert.deepEqual(harness.settingsStore.getSyncConsentRecord(), {
        tier: "full",
        organizationId: ORG,
        bound: true,
      });
      assert.deepEqual(harness.sends, []);
    } finally {
      harness.dispose();
    }
  });
});

type OnboardingIpcModule = typeof import("../src/main/ipc/onboarding-ipc.js");

type IpcInvokeListener = (event: unknown, ...args: unknown[]) => unknown;

type RendererSend = { channel: string; args: unknown[] };

const SETTINGS_STORE_NAME = "desktop-settings";
