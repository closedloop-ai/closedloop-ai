import assert from "node:assert/strict";
import { describe, test, vi } from "vitest";
import { registerCloudControlIpcHandlers } from "../src/main/ipc/cloud-control-ipc.js";
import { CloudControlIpcChannel } from "../src/shared/cloud-control-ipc-channel.js";
import {
  createIpcRegistrar,
  isTrustedSenderDouble,
  TRUSTED_EVENT,
  UNTRUSTED_EVENT,
  UNTRUSTED_SENDER_ERROR,
} from "./helpers/ipc-registrar.js";

type CloudState = { enabled: boolean };

function registerWithState(
  initial: CloudState,
  isTrustedSender: (sender: unknown) => boolean = isTrustedSenderDouble
) {
  const state: CloudState = { ...initial };
  const setCloudConnectionEnabled = vi.fn((enabled: boolean) => {
    state.enabled = enabled;
  });
  const harness = createIpcRegistrar();
  registerCloudControlIpcHandlers(harness.registrar, {
    isTrustedSender,
    getCloudConnectionEnabled: () => state.enabled,
    setCloudConnectionEnabled,
  });
  return { harness, state, setCloudConnectionEnabled };
}

describe("cloud-control IPC registration", () => {
  test("registers exactly the channels the contract declares", () => {
    const { harness } = registerWithState({ enabled: true });
    assert.deepEqual(
      [...harness.channels()].sort(),
      Object.values(CloudControlIpcChannel).sort()
    );
  });
});

describe("cloud-control IPC setter gates", () => {
  test("SetCloudConnectionEnabled rejects an untrusted sender before mutating", () => {
    const { harness, state, setCloudConnectionEnabled } = registerWithState({
      enabled: true,
    });

    assert.throws(
      () =>
        harness.invoke(
          CloudControlIpcChannel.SetCloudConnectionEnabled,
          UNTRUSTED_EVENT,
          false
        ),
      UNTRUSTED_SENDER_ERROR
    );
    assert.equal(setCloudConnectionEnabled.mock.calls.length, 0);
    assert.equal(state.enabled, true);
  });
});

describe("cloud-control IPC setter behaviour for a trusted sender", () => {
  test("SetCloudConnectionEnabled coerces a falsy non-boolean payload", () => {
    const { harness, setCloudConnectionEnabled } = registerWithState({
      enabled: true,
    });

    const result = harness.invoke(
      CloudControlIpcChannel.SetCloudConnectionEnabled,
      TRUSTED_EVENT,
      0
    );

    assert.deepEqual(setCloudConnectionEnabled.mock.calls[0], [false]);
    assert.deepEqual(result, { enabled: false });
  });

  test("the setter reports the store's post-set value, not the requested one", () => {
    const harness = createIpcRegistrar();
    const setCloudConnectionEnabled = vi.fn((_enabled: boolean) => {});
    registerCloudControlIpcHandlers(harness.registrar, {
      isTrustedSender: isTrustedSenderDouble,
      getCloudConnectionEnabled: () => false,
      setCloudConnectionEnabled,
    });

    const result = harness.invoke(
      CloudControlIpcChannel.SetCloudConnectionEnabled,
      TRUSTED_EVENT,
      true
    );

    assert.equal(setCloudConnectionEnabled.mock.calls.length, 1);
    assert.deepEqual(result, { enabled: false });
  });
});

describe("cloud-control IPC getters are ungated by design", () => {
  test("GetCloudConnectionEnabled answers an untrusted sender", () => {
    const { harness } = registerWithState({ enabled: false });

    assert.equal(
      harness.invoke(
        CloudControlIpcChannel.GetCloudConnectionEnabled,
        UNTRUSTED_EVENT
      ),
      false
    );
  });
});
