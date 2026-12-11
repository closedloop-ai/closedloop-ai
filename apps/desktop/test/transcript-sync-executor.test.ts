import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { basename, dirname } from "node:path";
import type { Readable } from "node:stream";
import { TranscriptUploadStatus } from "@repo/api/src/types/desktop-transcripts";
import { TranscriptSkipReason } from "@repo/api/src/types/transcript-skip-reason-constants";
import { test } from "vitest";
import type { TranscriptUploadedInput } from "../src/main/database/transcript-sync-settle.js";
import { createTranscriptSyncExecutor } from "../src/main/transcript-sync/transcript-sync-executor.js";
import { redactedArchiveCursorTargetId } from "../src/main/transcript-sync/transcript-sync-types.js";
import { prepareRedactedTranscriptUploadWindow } from "../src/main/transcript-sync/transcript-upload-window.js";
import {
  A32,
  fakeFsDeps,
  fakeUploadWindow,
  fingerprint,
  NOW,
  recordingClient,
  recordingStore,
  SHA256_HEX_PATTERN,
  withTempTranscript,
} from "./helpers/transcript-sync-executor-fixtures.js";

test("fullPut uploads the whole window with the checksum header and completes", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "https://s3/put",
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    500
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 1)),
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.equal(store.uploadingMarks.length, 1);
  assert.equal(client.puts.length, 1);
  assert.equal(client.puts[0].length, 500);
  assert.equal(client.puts[0].body.length, 500);
  assert.equal(client.puts[0].crc, "crc-500");
  assert.equal(client.completeRequests.length, 1);
});

test("fullPut uploads redacted archive bytes and reports their object identity", async () => {
  const harmlessSecretShape = `sk_live_${A32}`;
  const rawLine = `${JSON.stringify({
    message: `token ${harmlessSecretShape} done`,
  })}\n`;
  const expectedRedacted = `${JSON.stringify({
    message: "token [REDACTED:sk_live] done",
  })}\n`;
  const expectedLength = Buffer.byteLength(expectedRedacted);

  await withTempTranscript(
    "redacted-full.jsonl",
    rawLine,
    async (sourcePath) => {
      const store = recordingStore();
      const client = recordingClient(
        {
          mode: "fullPut",
          url: "https://s3/put-redacted",
          planEndOffset: expectedLength,
          syncedByteOffset: 0,
          storedEtag: null,
        },
        expectedLength
      );
      const executor = createTranscriptSyncExecutor({
        store,
        client,
        getComputeTargetId: () => "ct-1",
        now: () => NOW,
      });

      const result = await executor.syncFile(fingerprint({ sourcePath }));

      assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
      assert.equal(client.puts.length, 1);
      assert.equal(client.puts[0].length, expectedLength);
      assert.equal(client.puts[0].body.toString("utf8"), expectedRedacted);
      assert.equal(client.puts[0].body.includes(harmlessSecretShape), false);

      const planRequest = client.planRequests[0] as {
        planEndOffset: number;
        sha256: string;
        crc64nvme: string;
      };
      assert.equal(planRequest.planEndOffset, expectedLength);
      assert.match(planRequest.sha256, SHA256_HEX_PATTERN);
      assert.equal(planRequest.crc64nvme, client.puts[0].crc);

      const completeRequest = client.completeRequests[0] as {
        planEndOffset: number;
        sha256: string;
        crc64nvme: string;
      };
      assert.equal(completeRequest.planEndOffset, expectedLength);
      assert.equal(completeRequest.sha256, planRequest.sha256);
      assert.equal(completeRequest.crc64nvme, planRequest.crc64nvme);
    }
  );
});

test("ISS-15266: a fullPut that fails before reading its body has the staged read closed when the window is disposed", async () => {
  const rawLine = `${JSON.stringify({ message: "safe" })}\n`;
  const length = Buffer.byteLength(rawLine);

  await withTempTranscript("unread-body.jsonl", rawLine, async (sourcePath) => {
    const client = recordingClient(
      {
        mode: "fullPut",
        url: "https://s3/put-unread",
        planEndOffset: length,
        syncedByteOffset: 0,
        storedEtag: null,
      },
      length
    );
    const bodies: Readable[] = [];
    client.uploadPut = (_url, body) => {
      bodies.push(body);
      return Promise.reject(new Error("upload failed"));
    };
    const executor = createTranscriptSyncExecutor({
      store: recordingStore(),
      client,
      getComputeTargetId: () => "ct-1",
      now: () => NOW,
    });

    await assert.rejects(
      () => executor.syncFile(fingerprint({ sourcePath })),
      UPLOAD_FAILED_PATTERN
    );

    assert.equal(bodies.length, 1);
    assert.equal(bodies[0].closed, true);
  });
});

test("ISS-15266: a staged read that errors before it closes during dispose still disposes cleanly", async () => {
  const rawLine = `${JSON.stringify({ message: "safe" })}\n`;
  const length = Buffer.byteLength(rawLine);

  await withTempTranscript(
    "errored-body.jsonl",
    rawLine,
    async (sourcePath) => {
      const stagingRoot = dirname(sourcePath);
      const previousTmpDir = process.env.TMPDIR;
      process.env.TMPDIR = stagingRoot;

      try {
        const client = recordingClient(
          {
            mode: "fullPut",
            url: "https://s3/put-errored",
            planEndOffset: length,
            syncedByteOffset: 0,
            storedEtag: null,
          },
          length
        );
        const bodies: Readable[] = [];
        client.uploadPut = (_url, body) => {
          bodies.push(body);
          return Promise.reject(new Error("upload failed"));
        };
        const logs: string[] = [];
        const disposals: Promise<void>[] = [];
        const executor = createTranscriptSyncExecutor({
          store: recordingStore(),
          client,
          getComputeTargetId: () => "ct-1",
          now: () => NOW,
          log: (message) => logs.push(message),
          prepareUploadWindow: async (...args) => {
            const uploadWindow = await prepareRedactedTranscriptUploadWindow(
              ...args
            );
            return {
              ...uploadWindow,
              dispose: () => {
                for (const body of bodies) {
                  body.destroy(new Error("staged read failed"));
                }
                const disposal = uploadWindow.dispose();
                disposals.push(disposal);
                return disposal;
              },
            };
          },
        });

        await assert.rejects(
          () => executor.syncFile(fingerprint({ sourcePath })),
          UPLOAD_FAILED_PATTERN
        );

        assert.equal(disposals.length, 1);
        await assert.doesNotReject(disposals[0]);
        assert.deepEqual(readdirSync(stagingRoot), [basename(sourcePath)]);
        assert.equal(
          logs.some((message) => message.includes(CLEANUP_FAILED_LOG)),
          false
        );
      } finally {
        if (previousTmpDir === undefined) {
          Reflect.deleteProperty(process.env, "TMPDIR");
        } else {
          process.env.TMPDIR = previousTmpDir;
        }
      }
    }
  );
});

test("multipart PUTs each delta part's byte range then completes with uploadId", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "multipart",
      uploadId: "up-1",
      parts: [
        { partNumber: 1, offset: 0, byteLength: 300, url: "u1" },
        { partNumber: 2, offset: 300, byteLength: 200, url: "u2" },
      ],
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    500
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 2)),
  });

  const result = await executor.syncFile(fingerprint());
  assert.equal(result.kind, "uploaded");
  assert.deepEqual(
    client.parts.map((p) => p.length),
    [300, 200]
  );
  assert.deepEqual(
    client.parts.map((p) => p.body.length),
    [300, 200]
  );
  const completeReq = client.completeRequests[0] as { uploadId?: string };
  assert.equal(completeReq.uploadId, "up-1");
});

test("multipart uploads redacted subagent bytes split across S3 part boundaries", async () => {
  const harmlessSecretShape = `sk_live_${A32}`;
  const rawContent =
    `${JSON.stringify({ message: `first ${harmlessSecretShape}` })}\n` +
    `${JSON.stringify({ message: "second line" })}\n`;
  const expectedRedacted =
    `${JSON.stringify({ message: "first [REDACTED:sk_live]" })}\n` +
    `${JSON.stringify({ message: "second line" })}\n`;
  const expectedBytes = Buffer.from(expectedRedacted);
  const splitOffset = expectedRedacted.indexOf("[REDACTED:sk_live]") + 8;

  await withTempTranscript(
    "redacted-subagent.jsonl",
    rawContent,
    async (sourcePath) => {
      const store = recordingStore();
      const client = recordingClient(
        {
          mode: "multipart",
          uploadId: "up-redacted",
          parts: [
            { partNumber: 1, offset: 0, byteLength: splitOffset, url: "u1" },
            {
              partNumber: 2,
              offset: splitOffset,
              byteLength: expectedBytes.length - splitOffset,
              url: "u2",
            },
          ],
          planEndOffset: expectedBytes.length,
          syncedByteOffset: 0,
          storedEtag: null,
        },
        expectedBytes.length
      );
      const executor = createTranscriptSyncExecutor({
        store,
        client,
        getComputeTargetId: () => "ct-1",
        now: () => NOW,
      });

      const result = await executor.syncFile(
        fingerprint({ fileKey: "subagent:agent-1", sourcePath })
      );

      assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
      assert.deepEqual(
        client.parts.map((part) => part.length),
        [splitOffset, expectedBytes.length - splitOffset]
      );
      const storedBody = Buffer.concat(client.parts.map((part) => part.body));
      assert.equal(storedBody.toString("utf8"), expectedRedacted);
      assert.equal(storedBody.includes(harmlessSecretShape), false);

      const planRequest = client.planRequests[0] as {
        fileKey: string;
        planEndOffset: number;
      };
      assert.equal(planRequest.fileKey, "subagent:agent-1");
      assert.equal(planRequest.planEndOffset, expectedBytes.length);
      const completeRequest = client.completeRequests[0] as {
        fileKey: string;
        planEndOffset: number;
        mode: string;
        uploadId?: string;
      };
      assert.equal(completeRequest.fileKey, "subagent:agent-1");
      assert.equal(completeRequest.planEndOffset, expectedBytes.length);
      assert.equal(completeRequest.mode, "multipart");
      assert.equal(completeRequest.uploadId, "up-redacted");
    }
  );
});

test("noop records the server offset without uploading", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 500, storedEtag: "etag-noop" },
    500
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 3)),
  });

  const result = await executor.syncFile(fingerprint());
  assert.deepEqual(result, { kind: "noop" });
  assert.equal(client.puts.length, 0);
  assert.equal(client.parts.length, 0);
  assert.equal(store.uploaded.length, 1);
});

test("no complete line yet is skipped and idled", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(100, 4)),
    prepareUploadWindow: () =>
      Promise.resolve({
        ...fakeUploadWindow(Buffer.alloc(0)),
        rawBytesPrepared: 0,
      }),
  });

  const result = await executor.syncFile(fingerprint());
  assert.equal(result.kind, "skipped");
  assert.deepEqual(store.idled, ["sess-1:main"]);
});

test("prefixSha256 is sent only for redacted-domain cursors on the current compute target", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 500, storedEtag: null },
    500
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 5)),
  });

  await executor.syncFile(
    fingerprint({
      syncedByteOffset: 200,
      syncedSha256: "old-sha",
      syncedComputeTargetId: "ct-OTHER",
    })
  );
  await executor.syncFile(
    fingerprint({
      syncedByteOffset: 200,
      syncedSha256: "legacy-raw-sha",
      syncedComputeTargetId: "ct-1",
    })
  );
  await executor.syncFile(
    fingerprint({
      syncedByteOffset: 200,
      syncedSha256: "good-sha",
      syncedComputeTargetId: redactedArchiveCursorTargetId("ct-1"),
    })
  );

  const first = client.planRequests[0] as { prefixSha256?: string };
  const second = client.planRequests[1] as { prefixSha256?: string };
  const third = client.planRequests[2] as { prefixSha256?: string };
  assert.equal(first.prefixSha256, undefined);
  assert.equal(second.prefixSha256, undefined);
  assert.equal(third.prefixSha256, "good-sha");
});

test("a still-growing file reports not caught up (stays queued for the next tick)", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "u",
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    300
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 6)),
  });

  const result = await executor.syncFile(
    fingerprint({
      syncedByteOffset: 200,
      syncedSha256: "prior-prefix-sha",
      syncedComputeTargetId: "ct-1",
    })
  );
  assert.deepEqual(result, { kind: "uploaded", caughtUp: false });
  assert.equal(store.uploaded.length, 1);
  const recorded = store.uploaded[0] as TranscriptUploadedInput;
  assert.equal(recorded.syncedByteOffset, 300);
  assert.equal(recorded.syncedSha256, "prior-prefix-sha");
  assert.equal(
    recorded.syncedComputeTargetId,
    redactedArchiveCursorTargetId("ct-1")
  );
  assert.equal(recorded.caughtUp, false);
});

test("a caught-up upload records the fresh window hash as the prefix", async () => {
  const store = recordingStore();
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "u",
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    500
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(500, 6)),
  });

  const result = await executor.syncFile(
    fingerprint({ syncedSha256: "prior-prefix-sha" })
  );
  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  const recorded = store.uploaded[0] as { syncedSha256: string | null };
  assert.equal(recorded.syncedSha256, "sha-500");
});

test("successful sync is not failed when redacted temp cleanup fails", async () => {
  const store = recordingStore();
  const logs: string[] = [];
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "u",
      planEndOffset: 5,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    5
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    log: (message) => logs.push(message),
    ...fakeFsDeps(Buffer.from("abcde")),
    prepareUploadWindow: () =>
      Promise.resolve({
        ...fakeUploadWindow(Buffer.from("abcde")),
        dispose: () => Promise.reject(new Error("rm failed")),
      }),
  });

  const result = await executor.syncFile(fingerprint());

  assert.deepEqual(result, { kind: "uploaded", caughtUp: true });
  assert.equal(store.uploaded.length, 1);
  assert.equal(store.failures.length, 0);
  assert.equal(
    logs.some((message) => message.includes(CLEANUP_FAILED_LOG)),
    true
  );
});

test("a failed upload window sends no plan, skip or completion", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(Buffer.from("complete\n")),
    prepareUploadWindow: () => Promise.reject(new Error("scratch read failed")),
  });

  await assert.rejects(() => executor.syncFile(fingerprint()), {
    name: "TranscriptPreparationError",
  });
  assert.equal(store.uploaded.length, 0);
  assert.equal(client.planRequests.length, 0);
  assert.equal(client.skipRequests.length, 0);
  assert.equal(client.completeRequests.length, 0);
});

test("ISS-4621/ISS-4695: notifyPermanentSkip reports the cloud ack + status (acked skipped / transport-fail / offline)", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fakeFsDeps(null),
  });

  assert.deepEqual(
    await executor.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.RetriesExhausted
    ),
    {
      acked: true,
      status: TranscriptUploadStatus.Skipped,
      reason: TranscriptSkipReason.TooLarge,
    }
  );
  assert.deepEqual(client.skipRequests[0], {
    computeTargetId: "ct-1",
    externalSessionId: "sess-1",
    fileKey: "main",
    sourceHarness: "claude",
    reason: "retries_exhausted",
  });

  assert.deepEqual(
    await executor.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.RetriesExhausted,
      "ct-attempt"
    ),
    {
      acked: true,
      status: TranscriptUploadStatus.Skipped,
      reason: TranscriptSkipReason.TooLarge,
    }
  );
  assert.deepEqual(
    (client.skipRequests[1] as { computeTargetId: string }).computeTargetId,
    "ct-attempt"
  );

  assert.deepEqual(
    await executor.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.EnvironmentUnavailable,
      null
    ),
    { acked: false }
  );
  assert.equal(client.skipRequests.length, 2, "no skip request was sent");

  // drain-queue reads to AVOID dead-lettering (the cloud holds the bytes),
  // unless that archive is behind this file (ISS-14763).
  client.skip = () =>
    Promise.resolve({
      status: TranscriptUploadStatus.Uploaded,
      permanentFailureReason: TranscriptSkipReason.RetriesExhausted,
      sessionDetailId: null,
    });
  assert.deepEqual(
    await executor.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.RetriesExhausted
    ),
    {
      acked: true,
      status: TranscriptUploadStatus.Uploaded,
      reason: TranscriptSkipReason.RetriesExhausted,
    }
  );

  client.skip = () => Promise.reject(new Error("relay 502"));
  assert.deepEqual(
    await executor.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.RetriesExhausted
    ),
    { acked: false }
  );

  const offline = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => null,
    now: () => NOW,
    ...fakeFsDeps(null),
  });
  assert.deepEqual(
    await offline.notifyPermanentSkip(
      fingerprint(),
      TranscriptSkipReason.RetriesExhausted
    ),
    { acked: false }
  );
});

test("marks the row uploading before any stat/checksum read (FEA-2827 race guard)", async () => {
  const order: string[] = [];
  const store = recordingStore();
  store.markUploading = () => {
    order.push("markUploading");
    return Promise.resolve(true);
  };
  const client = recordingClient(
    {
      mode: "fullPut",
      url: "u",
      planEndOffset: 500,
      syncedByteOffset: 0,
      storedEtag: null,
    },
    500
  );
  const fs = fakeFsDeps(Buffer.alloc(500, 8));
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => "ct-1",
    now: () => NOW,
    ...fs,
    statFile: (_path: string) => {
      order.push("statFile");
      return fs.statFile();
    },
    prepareUploadWindow: (path: string, rawEndOffset: number) => {
      order.push("prepareUploadWindow");
      assert.equal(rawEndOffset, 500);
      return fs.prepareUploadWindow(path, rawEndOffset);
    },
  });

  await executor.syncFile(fingerprint());
  assert.equal(order[0], "markUploading");
  assert.deepEqual(order, ["markUploading", "statFile", "prepareUploadWindow"]);
});

test("syncing while offline throws", async () => {
  const store = recordingStore();
  const client = recordingClient(
    { mode: "noop", syncedByteOffset: 0, storedEtag: null },
    0
  );
  const executor = createTranscriptSyncExecutor({
    store,
    client,
    getComputeTargetId: () => null,
    now: () => NOW,
    ...fakeFsDeps(Buffer.alloc(10, 7)),
  });

  await assert.rejects(() => executor.syncFile(fingerprint()));
});

test("uploads an oversized line with redaction across each source read boundary", {
  timeout: 120_000,
}, async () => {
  const sourceLength = 8_403_134;
  const sourceReadSize = 64 * 1024;
  const secret = ` sk_live_${A32} `;
  const raw = Buffer.alloc(sourceLength, "x");
  raw.write('{"message":"');
  raw.write('"}\n', raw.length - 3);
  for (
    let boundary = sourceReadSize;
    boundary < raw.length;
    boundary += sourceReadSize
  ) {
    raw.write(secret, boundary - Math.floor(secret.length / 2));
  }
  const source = raw.toString("utf8");
  const expected = Buffer.from(
    source.replaceAll(secret, " [REDACTED:sk_live] ")
  );
  const expectedSha =
    "a2e8e2d67d475fcc95da40228777c2d16c6b4bc8d59bc2679bbe9b1033ea1cc8";

  assert.equal(raw.length, sourceLength);
  assert.equal(
    createHash("sha256").update(expected).digest("hex"),
    expectedSha
  );
  assert.equal(expected.includes(secret), false);
  assert.ok(expected.length < raw.length);

  await withTempTranscript(
    "oversized-line.jsonl",
    source,
    async (sourcePath) => {
      const store = recordingStore();
      const client = recordingClient(
        {
          mode: "fullPut",
          url: "https://s3/oversized-line",
          planEndOffset: expected.length,
          syncedByteOffset: 0,
          storedEtag: null,
        },
        expected.length
      );
      const executor = createTranscriptSyncExecutor({
        store,
        client,
        getComputeTargetId: () => "ct-1",
        now: () => NOW,
      });

      assert.deepEqual(await executor.syncFile(fingerprint({ sourcePath })), {
        kind: "uploaded",
        caughtUp: true,
      });
      assert.equal(client.puts.length, 1);
      assert.ok(client.puts[0].body.equals(expected));
      assert.equal(client.planRequests.length, 1);
      assert.partialDeepStrictEqual(client.planRequests[0], {
        planEndOffset: expected.length,
        sha256: expectedSha,
      });
      assert.equal(client.completeRequests.length, 1);
      assert.partialDeepStrictEqual(client.completeRequests[0], {
        planEndOffset: expected.length,
        sha256: expectedSha,
        crc64nvme: client.puts[0].crc,
      });
    }
  );
});

test("append is offered only when the staged source matches the committed redacted prefix", async () => {
  const head = '{"first":true}\n';
  const length = Buffer.byteLength(head);
  const expectedSha = createHash("sha256").update(head).digest("hex");
  await withTempTranscript(
    "resume-prefix.jsonl",
    `${head}{"next":true}\n`,
    async (sourcePath) => {
      const store = recordingStore();
      const client = recordingClient(
        { mode: "noop", syncedByteOffset: 0, storedEtag: null },
        0
      );
      const executor = createTranscriptSyncExecutor({
        store,
        client,
        getComputeTargetId: () => "ct-1",
        now: () => NOW,
      });
      for (const syncedSha256 of [expectedSha, "changed-prefix"]) {
        await executor.syncFile(
          fingerprint({
            sourcePath,
            syncedByteOffset: length,
            syncedSha256,
            syncedComputeTargetId: redactedArchiveCursorTargetId("ct-1"),
          })
        );
      }
      assert.equal(client.planRequests.length, 2);
      assert.partialDeepStrictEqual(client.planRequests[0], {
        prefixSha256: expectedSha,
      });
      assert.partialDeepStrictEqual(client.planRequests[1], {
        prefixSha256: undefined,
      });
    }
  );
});

test("a source truncated after stat never produces a plan or a completion", async () => {
  const line = '{"message":"after truncation"}\n';
  await withTempTranscript("truncated.jsonl", line, async (sourcePath) => {
    const store = recordingStore();
    const client = recordingClient(
      { mode: "noop", syncedByteOffset: 0, storedEtag: null },
      0
    );
    const executor = createTranscriptSyncExecutor({
      store,
      client,
      getComputeTargetId: () => "ct-1",
      now: () => NOW,
      statFile: () =>
        Promise.resolve({
          size: Buffer.byteLength(line) * 2,
          birthtimeMs: 0,
          mtimeMs: 0,
        }),
    });
    await assert.rejects(() => executor.syncFile(fingerprint({ sourcePath })), {
      name: "TranscriptPreparationError",
    });
    assert.deepEqual(client.planRequests, []);
    assert.deepEqual(client.completeRequests, []);
    assert.deepEqual(store.uploaded, []);
  });
});

const UPLOAD_FAILED_PATTERN = /upload failed/;
const CLEANUP_FAILED_LOG = "cleanup failed";
