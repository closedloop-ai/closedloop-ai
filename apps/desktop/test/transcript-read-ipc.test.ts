import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { success } from "@repo/api/src/types/common";
import { ORG_IDENTITY_HEADER } from "@repo/api/src/types/headers";
import type { IpcMainInvokeEvent, WebContents } from "electron";
import { afterAll, test } from "vitest";
import {
  registerTranscriptReadIpcHandler,
  type TranscriptReadDeps,
} from "../src/main/ipc/transcript-read-ipc.js";
import { buildTranscriptAppUrl } from "../src/main/transcript/transcript-read-cache.js";
import {
  TRANSCRIPT_CANCEL_CHANNEL,
  TRANSCRIPT_PREPARE_CHANNEL,
  type TranscriptPrepareResult,
} from "../src/shared/transcript-read-contract.js";
import { pollUntilDefined } from "./wait-for-condition.js";

const TRUSTED_SENDER = { id: 1 } as unknown as WebContents;
const UNTRUSTED_SENDER = { id: 2 } as unknown as WebContents;
const TRUSTED_EVENT = { sender: TRUSTED_SENDER } as IpcMainInvokeEvent;
const UNTRUSTED_EVENT = { sender: UNTRUSTED_SENDER } as IpcMainInvokeEvent;
const API_ORIGIN = "https://api.closedloop.test";
const SESSION_ID = "sess-1";
const EXTERNAL_SESSION_ID = "ext-harness-1";
const RAW_SHA = "a".repeat(64);
const SIGNED_S3 = "https://bucket.s3.us-east-1.amazonaws.com/main.jsonl?sig=x";
const TRANSCRIPT_BYTES = "line1\nline2\n";
const UNTRUSTED_SENDER_ERROR = /untrusted sender/;

const testRoot = mkdtempSync(path.join(tmpdir(), "transcript-read-ipc-test-"));
let counter = 0;
afterAll(() => rmSync(testRoot, { recursive: true, force: true }));

type FileDescriptorOverrides = {
  url?: string | null;
  rawSha256?: string | null;
  fileKey?: string;
};

function descriptorResponse(file: FileDescriptorOverrides = {}) {
  return success({
    sessionId: SESSION_ID,
    files: [
      {
        fileKey: file.fileKey ?? "main",
        availability: "available",
        url: file.url === undefined ? SIGNED_S3 : file.url,
        byteSize: TRANSCRIPT_BYTES.length,
        rawSha256: file.rawSha256 === undefined ? RAW_SHA : file.rawSha256,
        uploadedAt: "2026-07-16T00:00:00.000Z",
        lastObservedAt: "2026-07-16T00:00:00.000Z",
      },
    ],
  });
}

const LOCAL_BYTES = "local-line-1\nlocal-line-2\n";
const LOCAL_SHA = createHash("sha256").update(LOCAL_BYTES).digest("hex");

type HarnessOptions = {
  token?: string | null;
  identity?: { userId: string; organizationId: string } | null;
  descriptor?: unknown;
  accessStatus?: number;
  localPath?: string | null;
  resolveTrustedTranscriptPath?: (candidate: string) => string | null;
  downloadStatus?: number;
  maxAgeMs?: number;
  maxTotalBytes?: number;
};

type FetchCall = { url: string; headers: Headers | undefined };

function createHarness(options: HarnessOptions = {}) {
  counter += 1;
  const cacheDir = path.join(testRoot, `case-${counter}`);
  const fetchCalls: FetchCall[] = [];
  let handler:
    | ((
        event: IpcMainInvokeEvent,
        request: unknown
      ) => Promise<TranscriptPrepareResult>)
    | undefined;
  let cancelHandler:
    | ((event: IpcMainInvokeEvent, request: unknown) => Promise<void>)
    | undefined;

  const fetchImpl = ((input: string | URL, init?: RequestInit) => {
    const url = String(input);
    fetchCalls.push({ url, headers: init?.headers as Headers | undefined });
    if (new URL(url).pathname.endsWith("/transcript")) {
      const descriptor = options.descriptor ?? descriptorResponse();
      return Promise.resolve(
        new Response(JSON.stringify(descriptor), {
          status: options.accessStatus ?? 200,
        })
      );
    }
    return Promise.resolve(
      new Response(TRANSCRIPT_BYTES, { status: options.downloadStatus ?? 200 })
    );
  }) as typeof fetch;

  const hasLocalDeps = "localPath" in options;
  const localLookupArgs: Array<{ externalSessionId: string; fileKey: string }> =
    [];
  const deps: TranscriptReadDeps = {
    isTrustedSender: (sender) => sender === TRUSTED_SENDER,
    getAccessToken: () =>
      Promise.resolve("token" in options ? (options.token ?? null) : "tok-123"),
    getIdentity: () =>
      options.identity === undefined
        ? { userId: "u1", organizationId: "org-1" }
        : options.identity,
    resolveApiOrigin: () => API_ORIGIN,
    cacheDir,
    fetchImpl,
    now: () => 1_700_000_000_000,
    ...(options.maxAgeMs === undefined ? {} : { maxAgeMs: options.maxAgeMs }),
    ...(options.maxTotalBytes === undefined
      ? {}
      : { maxTotalBytes: options.maxTotalBytes }),
    ...(hasLocalDeps
      ? {
          getLocalTranscriptPath: (externalSessionId, fileKey) => {
            localLookupArgs.push({ externalSessionId, fileKey });
            return Promise.resolve(options.localPath ?? null);
          },
          resolveTrustedTranscriptPath:
            options.resolveTrustedTranscriptPath ?? ((candidate) => candidate),
        }
      : {}),
  };

  registerTranscriptReadIpcHandler(
    {
      handle: (channel, fn) => {
        if (channel === TRANSCRIPT_CANCEL_CHANNEL) {
          cancelHandler = fn as typeof cancelHandler;
        } else {
          handler = fn as typeof handler;
        }
      },
    },
    deps
  );
  if (!(handler && cancelHandler)) {
    throw new Error("transcript handlers were not registered");
  }
  return { handler, cancelHandler, fetchCalls, cacheDir, localLookupArgs };
}

const REQUEST = {
  sessionId: SESSION_ID,
  externalSessionId: EXTERNAL_SESSION_ID,
  fileKey: "main",
};

test("rejects an untrusted sender", () => {
  const { handler } = createHarness();
  assert.throws(
    () => handler(UNTRUSTED_EVENT, REQUEST),
    UNTRUSTED_SENDER_ERROR
  );
});

test("rejects a malformed request", async () => {
  const { handler } = createHarness();
  const result = await handler(TRUSTED_EVENT, { sessionId: SESSION_ID });
  assert.deepEqual(result, {
    kind: "error",
    message: "Malformed transcript request.",
  });
});

test("short-circuits to an error when signed out (no network)", async () => {
  const { handler, fetchCalls } = createHarness({ token: null });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "error",
    message: "Desktop is not signed in.",
  });
  assert.equal(fetchCalls.length, 0);
});

test("mints the URL via the read route, caches the bytes, and returns an app:// URL", async () => {
  const { handler, fetchCalls, cacheDir } = createHarness();
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(RAW_SHA),
    source: "cloud",
  });

  const accessCall = fetchCalls.find((call) =>
    new URL(call.url).pathname.endsWith("/transcript")
  );
  assert.ok(accessCall);
  assert.equal(
    accessCall.url,
    `${API_ORIGIN}/agent-sessions/${SESSION_ID}/transcript?fileKey=main`
  );
  assert.equal(accessCall.headers?.get("authorization"), "Bearer tok-123");
  assert.equal(accessCall.headers?.get(ORG_IDENTITY_HEADER), "org-1");

  assert.ok(fetchCalls.some((call) => call.url === SIGNED_S3));
  assert.equal(
    readFileSync(path.join(cacheDir, `${RAW_SHA}.jsonl`), "utf8"),
    TRANSCRIPT_BYTES
  );
});

test("errors when the requested fileKey is absent from the descriptor", async () => {
  const { handler } = createHarness({
    descriptor: descriptorResponse({ fileKey: "subagent:other" }),
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "error",
    message: "Transcript file not found.",
  });
});

test("errors when the file is not readable (null signed URL)", async () => {
  const { handler, fetchCalls } = createHarness({
    descriptor: descriptorResponse({ url: null }),
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "error",
    message: "Transcript is not available for reading.",
  });
  assert.equal(
    fetchCalls.some((call) => call.url === SIGNED_S3),
    false
  );
});

test("errors when the read route fails", async () => {
  const { handler } = createHarness({ accessStatus: 403 });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.equal(result.kind, "error");
});

function writeLocalTranscript(): string {
  counter += 1;
  const dir = mkdtempSync(path.join(testRoot, `local-${counter}-`));
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, LOCAL_BYTES);
  return file;
}

test("falls back to the local copy when the cloud file is not readable (null URL)", async () => {
  const localPath = writeLocalTranscript();
  const { handler, fetchCalls, cacheDir } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
  assert.equal(
    fetchCalls.some((call) => call.url === SIGNED_S3),
    false
  );
  assert.equal(
    readFileSync(path.join(cacheDir, `${LOCAL_SHA}.jsonl`), "utf8"),
    LOCAL_BYTES
  );
});

test("falls back to the local copy when the read route (descriptor) fails", async () => {
  const localPath = writeLocalTranscript();
  const { handler } = createHarness({ accessStatus: 500, localPath });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
});

test("restores the selected local bytes after eviction even when the cloud is readable", async () => {
  const localPath = writeLocalTranscript();
  const { handler, cacheDir, fetchCalls, localLookupArgs } = createHarness({
    localPath,
  });
  const url = buildTranscriptAppUrl(LOCAL_SHA);
  const result = await handler(TRUSTED_EVENT, {
    ...REQUEST,
    restoreLocalUrl: url,
    allowOversized: true,
  });
  assert.deepEqual(result, { kind: "ready", url, source: "local" });
  assert.deepEqual(fetchCalls, []);
  assert.deepEqual(localLookupArgs, [
    { externalSessionId: EXTERNAL_SESSION_ID, fileKey: "main" },
  ]);
  assert.equal(
    readFileSync(path.join(cacheDir, `${LOCAL_SHA}.jsonl`), "utf8"),
    LOCAL_BYTES
  );

  writeFileSync(localPath, "different local bytes");
  const changed = await handler(TRUSTED_EVENT, {
    ...REQUEST,
    restoreLocalUrl: url,
    allowOversized: true,
  });
  assert.deepEqual(changed, {
    kind: "error",
    message: "Transcript is not available for reading.",
  });
  assert.deepEqual(fetchCalls, []);
});

test("falls back to the local copy when the S3 byte download fails", async () => {
  const localPath = writeLocalTranscript();
  const { handler } = createHarness({ downloadStatus: 500, localPath });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
});

test("falls back to the local copy when the requested fileKey is absent", async () => {
  const localPath = writeLocalTranscript();
  const { handler } = createHarness({
    descriptor: descriptorResponse({ fileKey: "subagent:other" }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
});

test("falls back to the local copy when signed out (no token, no network)", async () => {
  const localPath = writeLocalTranscript();
  const { handler, fetchCalls } = createHarness({ token: null, localPath });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
  assert.equal(fetchCalls.length, 0);
});

test("refuses an untrusted local path — no SSRF/traversal regression", async () => {
  const { handler } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath: "/etc/passwd",
    resolveTrustedTranscriptPath: () => null,
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "error",
    message: "Transcript is not available for reading.",
  });
});

test("returns the cloud error when there is no local copy tracked", async () => {
  const { handler } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath: null,
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "error",
    message: "Transcript is not available for reading.",
  });
});

test("prefers the cloud copy when it is readable (fallback deps present)", async () => {
  const localPath = writeLocalTranscript();
  const { handler } = createHarness({ localPath });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(RAW_SHA),
    source: "cloud",
  });
});

function writeLargeLocalTranscript(size: number): string {
  counter += 1;
  const dir = mkdtempSync(path.join(testRoot, `local-big-${counter}-`));
  const file = path.join(dir, "session.jsonl");
  writeFileSync(file, "x".repeat(size));
  return file;
}

test("gates an oversized local fallback file behind the load cap without staging", async () => {
  const localPath = writeLargeLocalTranscript(64);
  const { handler, cacheDir } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, {
    ...REQUEST,
    maxAutoLoadBytes: 16,
  });
  assert.deepEqual(result, {
    kind: "oversized",
    byteSize: 64,
    source: "local",
  });
  assert.throws(() =>
    readFileSync(
      path.join(
        cacheDir,
        `${createHash("sha256").update("x".repeat(64)).digest("hex")}.jsonl`
      )
    )
  );
});

test("stages the oversized local file once the user opts in (allowOversized)", async () => {
  const localPath = writeLargeLocalTranscript(64);
  const bigSha = createHash("sha256").update("x".repeat(64)).digest("hex");
  const { handler, cacheDir } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, {
    ...REQUEST,
    maxAutoLoadBytes: 16,
    allowOversized: true,
  });
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(bigSha),
    source: "local",
  });
  assert.equal(
    readFileSync(path.join(cacheDir, `${bigSha}.jsonl`), "utf8"),
    "x".repeat(64)
  );
});

test("serves an under-cap local file directly (no oversize gate)", async () => {
  const localPath = writeLocalTranscript();
  const { handler } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, {
    ...REQUEST,
    maxAutoLoadBytes: 1024 * 1024,
  });
  assert.deepEqual(result, {
    kind: "ready",
    url: buildTranscriptAppUrl(LOCAL_SHA),
    source: "local",
  });
});

test("keys the local lookup by the harness externalSessionId, not the cloud sessionId", async () => {
  const localPath = writeLocalTranscript();
  const { handler, localLookupArgs } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.equal(result.kind, "ready");
  assert.equal(localLookupArgs.length, 1);
  assert.deepEqual(localLookupArgs[0], {
    externalSessionId: EXTERNAL_SESSION_ID,
    fileKey: "main",
  });
  assert.notEqual(localLookupArgs[0].externalSessionId, SESSION_ID);
});

test("does not attempt a local fallback when externalSessionId is absent", async () => {
  const localPath = writeLocalTranscript();
  const { handler, localLookupArgs } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
  });
  const result = await handler(TRUSTED_EVENT, {
    sessionId: SESSION_ID,
    fileKey: "main",
  });
  assert.deepEqual(result, {
    kind: "error",
    message: "Transcript is not available for reading.",
  });
  assert.equal(localLookupArgs.length, 0);
});

test("runs the cache eviction sweep after staging a local fallback", async () => {
  const localPath = writeLocalTranscript();
  const { handler, cacheDir } = createHarness({
    descriptor: descriptorResponse({ url: null, rawSha256: null }),
    localPath,
    maxAgeMs: 1,
  });
  mkdirSync(cacheDir, { recursive: true });
  const staleSha = "b".repeat(64);
  const stalePath = path.join(cacheDir, `${staleSha}.jsonl`);
  writeFileSync(stalePath, "stale\n");
  utimesSync(stalePath, 1_600_000_000, 1_600_000_000);

  const result = await handler(TRUSTED_EVENT, REQUEST);
  assert.equal(result.kind, "ready");
  assert.equal(
    readFileSync(path.join(cacheDir, `${LOCAL_SHA}.jsonl`), "utf8"),
    LOCAL_BYTES
  );
  assert.throws(() => readFileSync(stalePath));
});

test("registers on the transcript-prepare and cancel channels", () => {
  const channels: string[] = [];
  registerTranscriptReadIpcHandler(
    {
      handle: (ch) => {
        channels.push(ch);
      },
    },
    {
      isTrustedSender: () => false,
      getAccessToken: () => Promise.resolve(null),
      getIdentity: () => null,
      resolveApiOrigin: () => API_ORIGIN,
      cacheDir: testRoot,
    }
  );
  assert.ok(channels.includes(TRANSCRIPT_PREPARE_CHANNEL));
  assert.ok(channels.includes(TRANSCRIPT_CANCEL_CHANNEL));
});

function createHangingDownloadHarness() {
  counter += 1;
  const cacheDir = path.join(testRoot, `cancel-${counter}`);
  let downloadSignal: AbortSignal | undefined;
  const fetchImpl = ((input: string | URL, init?: RequestInit) => {
    const url = String(input);
    if (new URL(url).pathname.endsWith("/transcript")) {
      return Promise.resolve(
        new Response(JSON.stringify(descriptorResponse()), { status: 200 })
      );
    }
    downloadSignal = init?.signal as AbortSignal | undefined;
    return new Promise<Response>((_resolve, reject) => {
      downloadSignal?.addEventListener("abort", () =>
        reject(new Error("The operation was aborted"))
      );
    });
  }) as typeof fetch;

  let handler:
    | ((event: IpcMainInvokeEvent, req: unknown) => Promise<unknown>)
    | undefined;
  let cancelHandler:
    | ((event: IpcMainInvokeEvent, req: unknown) => Promise<void>)
    | undefined;
  registerTranscriptReadIpcHandler(
    {
      handle: (channel, fn) => {
        if (channel === TRANSCRIPT_CANCEL_CHANNEL) {
          cancelHandler = fn as typeof cancelHandler;
        } else {
          handler = fn as typeof handler;
        }
      },
    },
    {
      isTrustedSender: (sender) => sender === TRUSTED_SENDER,
      getAccessToken: () => Promise.resolve("tok-123"),
      getIdentity: () => null,
      resolveApiOrigin: () => API_ORIGIN,
      cacheDir,
      fetchImpl,
    }
  );
  if (!(handler && cancelHandler)) {
    throw new Error("transcript handlers were not registered");
  }
  return {
    handler,
    cancelHandler,
    getDownloadSignal: () => downloadSignal,
  };
}

function awaitDownloadSignal(
  getDownloadSignal: () => AbortSignal | undefined
): Promise<AbortSignal> {
  return pollUntilDefined(getDownloadSignal, {
    timeoutMs: 5000,
    intervalMs: 10,
    onTimeout: () => new Error("download never started within 5000ms"),
  });
}

test("cancelTranscriptPrepare aborts the in-flight main-process download", async () => {
  const { handler, cancelHandler, getDownloadSignal } =
    createHangingDownloadHarness();
  const requestId = "req-cancel-1";
  const pending = handler(TRUSTED_EVENT, {
    sessionId: SESSION_ID,
    fileKey: "main",
    requestId,
  });
  const signal = await awaitDownloadSignal(getDownloadSignal);
  assert.ok(signal, "download should have started");
  assert.equal(signal.aborted, false);

  await cancelHandler(TRUSTED_EVENT, { requestId });
  assert.equal(signal.aborted, true);
  const result = (await pending) as TranscriptPrepareResult;
  assert.equal(result.kind, "error");
});

test("cancelTranscriptPrepare rejects an untrusted sender", () => {
  const { cancelHandler } = createHangingDownloadHarness();
  assert.throws(
    () => cancelHandler(UNTRUSTED_EVENT, { requestId: "x" }),
    UNTRUSTED_SENDER_ERROR
  );
});

test("cancelTranscriptPrepare is a no-op for an unknown requestId", async () => {
  const { cancelHandler, signal, finish } = await startLivePrepare();
  await cancelHandler(TRUSTED_EVENT, { requestId: "never-registered" });
  assert.equal(signal.aborted, false);
  await finish();
});

test("cancelTranscriptPrepare ignores a malformed request", async () => {
  const { cancelHandler, requestId, signal, finish } = await startLivePrepare();
  await cancelHandler(TRUSTED_EVENT, { requestId: "" });
  await cancelHandler(TRUSTED_EVENT, {});
  await cancelHandler(TRUSTED_EVENT, { requestId, extra: true });
  assert.equal(signal.aborted, false);
  await finish();
});

async function startLivePrepare() {
  const { handler, cancelHandler, getDownloadSignal } =
    createHangingDownloadHarness();
  const requestId = "req-live";
  const pending = handler(TRUSTED_EVENT, {
    sessionId: SESSION_ID,
    fileKey: "main",
    requestId,
  });
  const signal = await awaitDownloadSignal(getDownloadSignal);
  const finish = async () => {
    await cancelHandler(TRUSTED_EVENT, { requestId });
    await pending;
  };
  return { cancelHandler, requestId, signal, finish };
}
