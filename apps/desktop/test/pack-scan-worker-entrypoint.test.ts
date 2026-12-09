import assert from "node:assert/strict";
import { afterEach, beforeAll, describe, it } from "vitest";
import {
  PackScanWorkerRequestType,
  PackScanWorkerResponseType,
} from "../src/main/packs/pack-scan-worker-protocol.js";

type MessageEvent = { data: unknown };
type MessageHandler = (event: MessageEvent) => void;

const posted: Record<string, unknown>[] = [];
let messageHandler: MessageHandler | null = null;

function installParentPortStub(): void {
  Reflect.set(process, "parentPort", {
    on: (event: string, handler: MessageHandler) => {
      if (event === "message") {
        messageHandler = handler;
      }
    },
    postMessage: (message: Record<string, unknown>) => {
      posted.push(message);
    },
  });
}

async function deliver(data: unknown): Promise<void> {
  if (!messageHandler) {
    throw new Error("the worker never subscribed to parentPort");
  }
  messageHandler({ data });
  await new Promise((resolve) => {
    setImmediate(resolve);
  });
}

describe("pack-scan-worker entrypoint (ISS-6708)", () => {
  beforeAll(async () => {
    installParentPortStub();
    await import("../src/main/packs/pack-scan-worker.js");
  });

  afterEach(() => {
    posted.length = 0;
  });

  it("subscribes to parentPort messages at import", () => {
    assert.equal(typeof messageHandler, "function");
  });

  it("answers a request it cannot parse with a failed response, not silence", async () => {
    await deliver({ requestId: "req-bad", type: "not-a-request-type" });

    assert.equal(posted.length, 1);
    assert.equal(posted[0].type, PackScanWorkerResponseType.Failed);
    assert.equal(posted[0].requestId, "req-bad");
    assert.equal(posted[0].message, "invalid pack scan request");
  });

  it("stays silent for a message carrying no request id to answer on", async () => {
    await deliver("this is not a message object");

    assert.deepEqual(posted, []);
  });

  it("serves a well-formed request, so the failure paths above are not the only reachable answer", async () => {
    await deliver({
      requestId: "req-ok",
      scanRoots: {},
      type: PackScanWorkerRequestType.Definitions,
    });

    assert.equal(posted.length, 1);
    assert.equal(posted[0].type, PackScanWorkerResponseType.Definitions);
    assert.equal(posted[0].requestId, "req-ok");
    assert.deepEqual(posted[0].definitions, []);
  });
});
