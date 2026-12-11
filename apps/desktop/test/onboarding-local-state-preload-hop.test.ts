import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  type OnboardingLocalStateIpcDeps,
  registerOnboardingLocalStateIpcHandlers,
} from "../src/main/ipc/onboarding-local-state-ipc.js";
import { createOnboardingLocalStateSource } from "../src/main/onboarding/onboarding-local-state-source.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import {
  ONBOARDING_INVENTORY_NO_REVISION,
  OnboardingInventoryStatus,
} from "../src/shared/onboarding-local-state-contract.js";
import { parseOnboardingLocalState } from "../src/shared/onboarding-local-state-parse.js";

const TRUSTED_SENDER = { id: "trusted-renderer" };

const UNTRUSTED_SENDER_PATTERN = /untrusted sender/;

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown;

function makeDeps(
  overrides: Partial<OnboardingLocalStateIpcDeps> = {}
): OnboardingLocalStateIpcDeps {
  return {
    isTrustedSender: (sender) => sender === TRUSTED_SENDER,
    isRendererWindowGone: () => false,
    source: createOnboardingLocalStateSource({
      transcriptStateDir: () => "/tmp/iss-8376-state",
      getComputeTargetId: () => "ct-01",
      runSweep: () => new Promise(() => undefined),
    }),
    ...overrides,
  };
}

function createHop(overrides: Partial<OnboardingLocalStateIpcDeps> = {}) {
  const handlers = new Map<string, IpcHandler>();
  const invokedChannels: string[] = [];

  registerOnboardingLocalStateIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    makeDeps(overrides)
  );

  const desktopApi = createDesktopApi({
    invoke: (channel: string, ...args: unknown[]) => {
      invokedChannels.push(channel);
      const handler = handlers.get(channel);
      if (!handler) {
        return Promise.reject(
          new Error(`no main handler registered for ${channel}`)
        );
      }
      return Promise.resolve(handler({ sender: TRUSTED_SENDER }, ...args));
    },
    on: () => undefined,
    removeListener: () => undefined,
    send: () => undefined,
  });

  return { desktopApi, invokedChannels };
}

describe("onboarding local-state preload hop (ISS-8376)", () => {
  test("createDesktopApi composes getOnboardingLocalState onto the channel main registers", async () => {
    const { desktopApi, invokedChannels } = createHop();

    assert.equal(
      typeof desktopApi.getOnboardingLocalState,
      "function",
      "createDesktopApi must expose getOnboardingLocalState; a dropped spread ships as a missing bridge"
    );

    const payload = await desktopApi.getOnboardingLocalState?.();

    assert.deepEqual(invokedChannels, ["desktop:get-onboarding-local-state"]);
    assert.ok(payload, "the handler answered");
  });

  test("the payload crossing the preload hop satisfies the renderer's boundary parser", async () => {
    const { desktopApi } = createHop();

    const parsed = parseOnboardingLocalState(
      await desktopApi.getOnboardingLocalState?.()
    );

    assert.notEqual(
      parsed,
      null,
      "the shipped producer's payload must clear the renderer's own parser"
    );
    assert.equal(parsed?.computeTargetId, "ct-01");
    assert.equal(
      parsed?.inventory.status,
      OnboardingInventoryStatus.Unavailable
    );
    assert.equal(
      parsed?.analysisEta.inventoryRevision,
      ONBOARDING_INVENTORY_NO_REVISION
    );
  });

  test("the attemptId the renderer sends is echoed back through the real hop", async () => {
    const { desktopApi } = createHop();

    const parsed = parseOnboardingLocalState(
      await desktopApi.getOnboardingLocalState?.({ attemptId: "attempt-7" })
    );

    assert.equal(parsed?.attemptId, "attempt-7");
  });

  test("an absent compute target crosses the hop omitted, never null", async () => {
    const { desktopApi } = createHop({
      source: createOnboardingLocalStateSource({
        transcriptStateDir: () => "/tmp/iss-8376-state",
        getComputeTargetId: () => null,
        runSweep: () => new Promise(() => undefined),
      }),
    });

    const payload = (await desktopApi.getOnboardingLocalState?.()) as Record<
      string,
      unknown
    >;

    assert.equal(
      Object.hasOwn(payload, "computeTargetId"),
      false,
      "an absent identity must be omitted; null reads as present-but-empty on a skewed peer"
    );
    assert.notEqual(parseOnboardingLocalState(payload), null);
  });

  test("an untrusted sender is refused on the channel main registers", () => {
    const handlers = new Map<string, IpcHandler>();
    registerOnboardingLocalStateIpcHandlers(
      {
        handle: (channel, listener) => {
          handlers.set(channel, listener);
        },
      },
      makeDeps({ isTrustedSender: () => false })
    );

    const handler = handlers.get("desktop:get-onboarding-local-state");
    if (!handler) {
      throw new Error("the channel was never registered");
    }
    assert.throws(
      () => handler({ sender: { id: "someone-else" } }),
      UNTRUSTED_SENDER_PATTERN
    );
  });
});
