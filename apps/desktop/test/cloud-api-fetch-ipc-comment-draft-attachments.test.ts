import assert from "node:assert/strict";
import { commentApiPaths } from "@repo/api/src/types/comment-thread-dto";
import { test, vi } from "vitest";
import { serveDocumentAsset } from "../src/main/ipc/document-asset-proxy.js";
import {
  createHarness,
  NOT_ALLOWLISTED_ERROR,
} from "./cloud-api-fetch-ipc-test-harness.js";

const ARTIFACT_ID = "0199a1b2-0000-7000-8000-00000000a001";
const ATTACHMENT_ID = "0199a1b2-0000-7000-8000-00000000d004";
const SIGNED_PUT =
  "https://comment-files.s3.us-east-1.amazonaws.com/comment-attachments/o/drafts/a?X-Amz-Signature=put";
const SIGNED_GET =
  "https://comment-files.s3.us-east-1.amazonaws.com/comment-attachments/o/drafts/a?X-Amz-Signature=get";
const CAPABILITY_URL = /^app:\/\/renderer\/document-assets\/[0-9a-f-]{36}$/;
const ADMISSION = { userId: "user-1", organizationId: "org-1", generation: 1 };

async function bridged(path: string, data: unknown) {
  const { invoke, fetchCalls } = createHarness(
    { getAccountAdmission: () => ADMISSION },
    Response.json({ success: true, data })
  );
  const result = await invoke({ path, method: "POST", body: "{}" });
  if (result.kind !== "response") {
    throw new Error(`expected a response, got ${result.message}`);
  }
  if (fetchCalls.length !== 1) {
    throw new Error(`expected one fetch, got ${fetchCalls.length}`);
  }
  return JSON.parse(result.bodyText).data;
}

function inAnHour(): string {
  return new Date(Date.now() + 3_600_000).toISOString();
}

test("swaps a draft upload's signed PUT for a capability main sends on", async () => {
  const data = await bridged(
    commentApiPaths.artifactDraftAttachments(ARTIFACT_ID),
    {
      attachmentId: ATTACHMENT_ID,
      uploadUrl: SIGNED_PUT,
      expiresAt: inAnHour(),
    }
  );
  const storage = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 200 }));

  const response = await serveDocumentAsset(
    new Request(data.uploadUrl, {
      method: "PUT",
      body: "png",
      headers: { "Content-Type": "image/png" },
    }),
    {},
    storage
  );

  assert.match(data.uploadUrl, CAPABILITY_URL);
  assert.equal(response.status, 200);
  const [target, init] = storage.mock.calls[0];
  assert.equal(target, SIGNED_PUT);
  assert.equal(init.method, "PUT");
});

test("admits the draft's confirmation and leaves its answer as sent", async () => {
  const data = await bridged(
    commentApiPaths.draftAttachmentComplete(ATTACHMENT_ID),
    { attachmentId: ATTACHMENT_ID }
  );

  assert.deepEqual(data, { attachmentId: ATTACHMENT_ID });
});

test("swaps each resolved image's signed GET for a capability main serves", async () => {
  const data = await bridged(
    commentApiPaths.artifactAttachmentsResolve(ARTIFACT_ID),
    {
      images: [
        {
          attachmentId: ATTACHMENT_ID,
          url: SIGNED_GET,
          filename: "shot.png",
          mimeType: "image/png",
          sizeBytes: 3,
          expiresAt: inAnHour(),
        },
      ],
      skipped: [],
    }
  );
  const storage = vi.fn().mockResolvedValue(
    new Response("png", {
      status: 200,
      headers: { "Content-Type": "image/png" },
    })
  );

  const [image] = data.images;
  const response = await serveDocumentAsset(
    new Request(image.url, { method: "GET" }),
    {},
    storage
  );

  assert.match(image.url, CAPABILITY_URL);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Disposition"), null);
  assert.equal(storage.mock.calls[0][0], SIGNED_GET);
});

test("refuses the neighbours of the draft routes", async () => {
  for (const path of [
    `/artifacts/${ARTIFACT_ID}/comments/attachments`,
    `/artifacts/${ARTIFACT_ID}/comments/attachments/drafts/${ATTACHMENT_ID}`,
    `/comments/attachments/drafts/${ATTACHMENT_ID}`,
    `/comments/attachments/drafts/${ATTACHMENT_ID}/complete/x`,
  ]) {
    const { invoke, fetchCalls } = createHarness();

    const result = await invoke({ path, method: "POST", body: "{}" });

    assert.equal(result.kind, "network-error", `POST ${path} must be refused`);
    if (result.kind === "network-error") {
      assert.match(result.message, NOT_ALLOWLISTED_ERROR);
    }
    assert.equal(fetchCalls.length, 0);
  }
});
