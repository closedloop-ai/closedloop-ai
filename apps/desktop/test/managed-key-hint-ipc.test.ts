import assert from "node:assert/strict";
import { afterEach, describe, test } from "vitest";
import { registerManagedKeyHintIpcHandlers } from "../src/main/ipc/managed-key-hint-ipc.js";
import type { ApiKeyStore } from "../src/main/settings/api-key-store.js";
import type { SettingsStore } from "../src/main/settings/settings-store.js";
import type { ApiKeyProvenance } from "../src/shared/contracts.js";
import { ManagedKeyHintIpcChannel } from "../src/shared/managed-key-hint-ipc-channel.js";
import {
  createIpcRegistrar,
  TRUSTED_EVENT,
  UNTRUSTED_EVENT,
} from "./helpers/ipc-registrar.js";
import { nodeTestTimers } from "./support/node-test-fake-timers.js";

const PINNED_TS = 1_700_000_000_000;
const PINNED_ISO = new Date(PINNED_TS).toISOString();

function makeApiKeyStoreDouble(
  opts: { provenance?: ApiKeyProvenance | null; throwOnGet?: boolean } = {}
): ApiKeyStore {
  const { provenance = "USER_CREATED", throwOnGet = false } = opts;
  return {
    getApiKeyProvenance(): ApiKeyProvenance | null {
      if (throwOnGet) {
        throw new Error("simulated apiKeyStore failure");
      }
      return provenance;
    },
  } as unknown as ApiKeyStore;
}

type SettingsStoreCalls = {
  setDismissedAt: (string | null)[];
  setLastSeenProvenance: ("DESKTOP_MANAGED" | "USER_CREATED")[];
};

function makeSettingsStoreDouble(
  opts: {
    dismissedAt?: string | null;
    lastSeenProvenance?: "DESKTOP_MANAGED" | "USER_CREATED" | null;
    throwOnSet?: boolean;
  } = {}
): { store: SettingsStore; calls: SettingsStoreCalls } {
  const {
    dismissedAt = null,
    lastSeenProvenance = null,
    throwOnSet = false,
  } = opts;
  const calls: SettingsStoreCalls = {
    setDismissedAt: [],
    setLastSeenProvenance: [],
  };
  const store = {
    getManagedKeyHintDismissedAt: (): string | null => dismissedAt,
    getManagedKeyHintLastSeenProvenance: ():
      | "DESKTOP_MANAGED"
      | "USER_CREATED"
      | null => lastSeenProvenance,
    setManagedKeyHintDismissedAt(value: string | null): void {
      if (throwOnSet) {
        throw new Error("simulated settingsStore failure");
      }
      calls.setDismissedAt.push(value);
    },
    setManagedKeyHintLastSeenProvenance(
      value: "DESKTOP_MANAGED" | "USER_CREATED"
    ): void {
      calls.setLastSeenProvenance.push(value);
    },
  } as unknown as SettingsStore;
  return { store, calls };
}

function makeRegistration(
  opts: {
    provenance?: ApiKeyProvenance | null;
    dismissedAt?: string | null;
    lastSeenProvenance?: "DESKTOP_MANAGED" | "USER_CREATED" | null;
    apiKeyStoreThrows?: boolean;
    settingsStoreThrowsOnSet?: boolean;
  } = {}
) {
  const apiKeyStore = makeApiKeyStoreDouble({
    provenance: opts.provenance ?? "USER_CREATED",
    throwOnGet: opts.apiKeyStoreThrows ?? false,
  });
  const { store: settingsStore, calls } = makeSettingsStoreDouble({
    dismissedAt: opts.dismissedAt ?? null,
    lastSeenProvenance: opts.lastSeenProvenance ?? null,
    throwOnSet: opts.settingsStoreThrowsOnSet ?? false,
  });
  const harness = createIpcRegistrar();
  registerManagedKeyHintIpcHandlers(harness.registrar, {
    apiKeyStore,
    settingsStore,
  });
  return { harness, calls };
}

describe("managed-key-hint IPC registration", () => {
  test("registers exactly the channels declared in ManagedKeyHintIpcChannel", () => {
    const { harness } = makeRegistration();
    assert.deepEqual(
      [...harness.channels()].sort(),
      Object.values(ManagedKeyHintIpcChannel).sort()
    );
  });
});

describe("GetManagedKeyHintState", () => {
  test("returns provenance and shouldShow=true when USER_CREATED and never dismissed", () => {
    const { harness } = makeRegistration({
      provenance: "USER_CREATED",
      dismissedAt: null,
      lastSeenProvenance: null,
    });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.GetManagedKeyHintState,
      UNTRUSTED_EVENT
    );

    assert.deepEqual(result, { provenance: "USER_CREATED", shouldShow: true });
  });

  test("returns shouldShow=false when provenance is DESKTOP_MANAGED", () => {
    const { harness } = makeRegistration({
      provenance: "DESKTOP_MANAGED",
      dismissedAt: null,
      lastSeenProvenance: null,
    });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.GetManagedKeyHintState,
      UNTRUSTED_EVENT
    );

    assert.deepEqual(result, {
      provenance: "DESKTOP_MANAGED",
      shouldShow: false,
    });
  });

  test("catch arm: returns safe default { shouldShow: false, provenance: null } when apiKeyStore throws", () => {
    const { harness } = makeRegistration({ apiKeyStoreThrows: true });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.GetManagedKeyHintState,
      UNTRUSTED_EVENT
    );

    assert.deepEqual(result, { shouldShow: false, provenance: null });
  });
});

describe("DismissManagedKeyHint", () => {
  afterEach(() => {
    nodeTestTimers.reset();
  });

  test("stores pinned dismissedAt ISO and provenance from apiKeyStore, returns { success: true }", () => {
    nodeTestTimers.enable(["Date"], { now: PINNED_TS });

    const { harness, calls } = makeRegistration({ provenance: "USER_CREATED" });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.DismissManagedKeyHint,
      UNTRUSTED_EVENT
    );

    assert.deepEqual(result, { success: true });
    assert.deepEqual(calls.setDismissedAt, [PINNED_ISO]);
    assert.deepEqual(calls.setLastSeenProvenance, ["USER_CREATED"]);
  });

  test("sources provenance from apiKeyStore only, not from renderer IPC args", () => {
    const { harness, calls } = makeRegistration({ provenance: "USER_CREATED" });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.DismissManagedKeyHint,
      TRUSTED_EVENT,
      "DESKTOP_MANAGED"
    );

    assert.deepEqual(result, { success: true });
    assert.deepEqual(calls.setLastSeenProvenance, ["USER_CREATED"]);
  });

  test("catch arm: returns safe default { success: false } when settingsStore throws", () => {
    nodeTestTimers.enable(["Date"], { now: PINNED_TS });
    const { harness } = makeRegistration({ settingsStoreThrowsOnSet: true });

    const result = harness.invoke(
      ManagedKeyHintIpcChannel.DismissManagedKeyHint,
      UNTRUSTED_EVENT
    );

    assert.deepEqual(result, { success: false });
  });
});
