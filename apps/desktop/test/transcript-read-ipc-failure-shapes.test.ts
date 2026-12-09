import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { success } from "@repo/api/src/types/common";
import type { IpcMainInvokeEvent } from "electron";
import { afterAll, describe, it } from "vitest";
import {
  registerTranscriptReadIpcHandler,
  type TranscriptReadDeps,
} from "../src/main/ipc/transcript-read-ipc.js";
import {
  buildTranscriptAppUrl,
  DEFAULT_TRANSCRIPT_CACHE_MAX_AGE_MS,
} from "../src/main/transcript/transcript-read-cache.js";
import {
  TRANSCRIPT_PREPARE_CHANNEL,
  type TranscriptPrepareResult,
} from "../src/shared/transcript-read-contract.js";

const API_ORIGIN = "https://api.closedloop.test";
const RAW_SHA = "b".repeat(64);
const SIGNED_S3 = "https://bucket.s3.us-east-1.amazonaws.com/main.jsonl?sig=y";
const REQUEST = {
  sessionId: "sess-1",
  externalSessionId: "ext-1",
  fileKey: "main",
};
const EVENT: IpcMainInvokeEvent = Object.create(null);

const testRoot = mkdtempSync(path.join(tmpdir(), "transcript-read-shapes-"));
let counter = 0;
afterAll(() => rmSync(testRoot, { recursive: true, force: true }));

function descriptor() {
  return success({
    sessionId: "sess-1",
    files: [
      {
        fileKey: "main",
        availability: "available",
        url: SIGNED_S3,
        byteSize: 4,
        rawSha256: RAW_SHA,
        uploadedAt: "2026-07-16T00:00:00.000Z",
        lastObservedAt: "2026-07-16T00:00:00.000Z",
      },
    ],
  });
}

type Prepare = (
  event: IpcMainInvokeEvent,
  request: unknown
) => Promise<TranscriptPrepareResult>;

function register(
  fetchImpl: typeof fetch,
  extra: Partial<TranscriptReadDeps> = {}
): Prepare {
  counter += 1;
  let prepare: Prepare | undefined;
  registerTranscriptReadIpcHandler(
    {
      handle: (channel, fn) => {
        if (channel === TRANSCRIPT_PREPARE_CHANNEL) {
          prepare = (event, request) =>
            Promise.resolve(fn(event, request)).then((value) => {
              if (value === undefined) {
                throw new Error("prepare resolved void");
              }
              return value;
            });
        }
      },
    },
    {
      isTrustedSender: () => true,
      getAccessToken: () => Promise.resolve("tok"),
      getIdentity: () => null,
      resolveApiOrigin: () => API_ORIGIN,
      cacheDir: path.join(testRoot, `case-${counter}`),
      fetchImpl,
      ...extra,
    }
  );
  if (!prepare) {
    throw new Error("prepare handler not registered");
  }
  return prepare;
}

function accessThen(onDownload: () => Promise<Response>): typeof fetch {
  return (input) => {
    if (new URL(String(input)).pathname.endsWith("/transcript")) {
      return Promise.resolve(
        new Response(JSON.stringify(descriptor()), { status: 200 })
      );
    }
    return onDownload();
  };
}

describe("cloud failure shapes", () => {
  it("rejects a descriptor that fails the schema", async () => {
    const prepare = register(() =>
      Promise.resolve(
        new Response(JSON.stringify(success({ bogus: true })), { status: 200 })
      )
    );
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "error",
      message: "transcript access response was malformed",
    });
  });

  it("uses the generic authorize message for a non-Error access throw", async () => {
    const prepare = register(() => Promise.reject("raw string"));
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "error",
      message: "Failed to authorize transcript.",
    });
  });

  it("uses the generic download message for a non-Error download throw", async () => {
    const prepare = register(accessThen(() => Promise.reject("raw string")));
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "error",
      message: "Failed to download transcript.",
    });
  });

  it("sweeps the cache on the default Date.now clock", async () => {
    const cacheDir = path.join(testRoot, "default-clock");
    mkdirSync(cacheDir, { recursive: true });
    const aged = path.join(cacheDir, `${"c".repeat(64)}.jsonl`);
    const fresh = path.join(cacheDir, `${"d".repeat(64)}.jsonl`);
    writeFileSync(aged, "old\n");
    writeFileSync(fresh, "new\n");
    const agedSeconds =
      (Date.now() - 2 * DEFAULT_TRANSCRIPT_CACHE_MAX_AGE_MS) / 1000;
    utimesSync(aged, agedSeconds, agedSeconds);
    const prepare = register(
      accessThen(() => Promise.resolve(new Response("abc\n", { status: 200 }))),
      { cacheDir }
    );
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "ready",
      url: buildTranscriptAppUrl(RAW_SHA),
      source: "cloud",
    });
    assert.equal(existsSync(aged), false);
    assert.equal(existsSync(fresh), true);
  });
});

describe("local fallback failure shapes", () => {
  it("returns the cloud error when the local lookup throws", async () => {
    let resolverCalls = 0;
    const prepare = register(() => Promise.reject(new Error("offline")), {
      getLocalTranscriptPath: () => Promise.reject(new Error("store gone")),
      resolveTrustedTranscriptPath: (candidate) => {
        resolverCalls += 1;
        return candidate;
      },
    });
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "error",
      message: "offline",
    });
    assert.equal(resolverCalls, 0);
  });

  it("returns the cloud error when staging the vetted local path fails", async () => {
    const missing = path.join(testRoot, "does-not-exist.jsonl");
    const prepare = register(() => Promise.reject(new Error("offline")), {
      getLocalTranscriptPath: () => Promise.resolve(missing),
      resolveTrustedTranscriptPath: (candidate) => candidate,
    });
    assert.deepEqual(await prepare(EVENT, REQUEST), {
      kind: "error",
      message: "offline",
    });
  });
});
