import assert from "node:assert/strict";
import {
  DeadEndPhase,
  DeadEndReason,
  DeadEndState,
  DeadEndTreatment,
} from "@closedloop-ai/telemetry-contract/app";
import { afterEach, test } from "vitest";
import {
  DeadEndTelemetryIpcChannel,
  registerDeadEndTelemetryIpcHandlers,
} from "../src/main/ipc/dead-end-telemetry-ipc.js";
import { createDesktopApi } from "../src/main/preload-common.js";
import type { DesktopDeadEndEventInput } from "../src/main/telemetry/app-otel-runtime-dead-end.js";
import { createDeadEndTelemetryRecorder } from "../src/main/telemetry/dead-end-telemetry-recorder.js";
import { reportDeadEndEvent } from "../src/renderer/hooks/use-dead-end-telemetry.js";
import {
  DEAD_END_TELEMETRY_CHANNEL,
  type DeadEndTelemetryPayload,
} from "../src/shared/dead-end-telemetry-contract.js";

const TRUSTED_SENDER = { id: "trusted-renderer" };

function createHop({ runtimeTakesRecord = true } = {}) {
  const emitted: DesktopDeadEndEventInput[] = [];
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  const invokedChannels: string[] = [];

  const recorder = createDeadEndTelemetryRecorder({
    emit: (input) => {
      if (!runtimeTakesRecord) {
        return false;
      }
      emitted.push(input);
      return true;
    },
  });

  registerDeadEndTelemetryIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: (sender) => sender === TRUSTED_SENDER,
      recordDeadEndTelemetry: (payload) => recorder.record(payload),
    }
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

  return { desktopApi, emitted, handlers, invokedChannels };
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
    return;
  }
  Reflect.deleteProperty(globalThis, "window");
});

function installRendererWindow(desktopApi: unknown): void {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { desktopApi },
    writable: true,
  });
}

function renderedPayload(): DeadEndTelemetryPayload {
  return {
    treatment: DeadEndTreatment.SessionsListUnavailable,
    phase: DeadEndPhase.Rendered,
    state: DeadEndState.Unavailable,
    reason: DeadEndReason.PermissionDenied,
    retryOffered: true,
    retryAttempt: 0,
    httpStatus: 403,
  };
}

test("the renderer's reporter reaches the runtime through the real preload method", async () => {
  const { desktopApi, emitted, invokedChannels } = createHop();
  installRendererWindow(desktopApi);

  reportDeadEndEvent(renderedPayload());
  await Promise.resolve();
  await Promise.resolve();

  assert.deepEqual(invokedChannels, [DEAD_END_TELEMETRY_CHANNEL]);
  assert.deepEqual(emitted, [renderedPayload()]);
});

test("the preload method answers with whether the record was actually taken", async () => {
  const taken = createHop();
  assert.deepEqual(
    await taken.desktopApi.recordDeadEndTelemetry(renderedPayload()),
    {
      ok: true,
    }
  );

  const dropped = createHop({ runtimeTakesRecord: false });
  assert.deepEqual(
    await dropped.desktopApi.recordDeadEndTelemetry(renderedPayload()),
    { ok: false }
  );
  assert.deepEqual(dropped.emitted, []);
});

test("an untrusted sender is refused before the recorder sees the payload", () => {
  const { emitted, handlers } = createHop();
  const handler = handlers.get(DeadEndTelemetryIpcChannel.RecordDeadEnd);

  assert.ok(handler, "the dead-end channel must be registered");
  assert.throws(() =>
    handler({ sender: { id: "hostile" } }, renderedPayload())
  );
  assert.deepEqual(emitted, []);
});
