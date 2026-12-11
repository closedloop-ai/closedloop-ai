import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { registerCoachingIpcHandlers } from "../src/main/ipc/coaching-ipc.js";
import { CoachingIpcChannel } from "../src/shared/coaching-ipc-channel.js";

type IpcHandler = (event: { sender?: unknown }, ...args: unknown[]) => unknown;

const UNTRUSTED_SENDER_ERROR = /untrusted sender/;
const TRUSTED_SENDER = {};

type RegisterOverrides = {
  isTrustedSender?: (sender: unknown) => boolean;
  isAgentCoachingTipsEnabled?: () => boolean;
};

function registerHandlers(
  overrides: RegisterOverrides = {}
): Map<string, IpcHandler> {
  const handlers = new Map<string, IpcHandler>();
  registerCoachingIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener as IpcHandler);
      },
    },
    {
      isTrustedSender: overrides.isTrustedSender ?? (() => true),
      isAgentCoachingTipsEnabled:
        overrides.isAgentCoachingTipsEnabled ?? (() => true),
      isCoachingPacksEnabled: () => true,
      getActiveCoachingPackSeeded: () => null,
      coachingPacksDir: () => "/tmp/coaching-packs",
    }
  );
  return handlers;
}

function getHandler(
  handlers: Map<string, IpcHandler>,
  channel: string
): IpcHandler {
  const handler = handlers.get(channel);
  if (!handler) {
    throw new Error(`${channel} handler was not registered`);
  }
  return handler;
}

describe("coaching Generate IPC trusted-sender gate", () => {
  test("rejects untrusted senders before running the local harness", async () => {
    const handler = getHandler(
      registerHandlers({ isTrustedSender: () => false }),
      CoachingIpcChannel.Generate
    );

    await assert.rejects(
      async () => await handler({ sender: "evil" }, "prompt"),
      UNTRUSTED_SENDER_ERROR
    );
  });

  test("gates sender trust before the disabled short-circuit", async () => {
    const handler = getHandler(
      registerHandlers({ isAgentCoachingTipsEnabled: () => false }),
      CoachingIpcChannel.Generate
    );

    assert.deepEqual(await handler({ sender: TRUSTED_SENDER }, "prompt"), {
      ok: true,
      output: "[]",
    });
  });
});
