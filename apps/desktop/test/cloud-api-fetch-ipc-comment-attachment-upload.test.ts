import assert from "node:assert/strict";
import { MAX_ATTACHMENT_FILE_SIZE_BYTES } from "@repo/api/src/types/attachment";
import { commentApiPaths } from "@repo/api/src/types/comment-thread-dto";
import { test, vi } from "vitest";
import { serveDocumentAsset } from "../src/main/ipc/document-asset-proxy.js";
import { createHarness } from "./cloud-api-fetch-ipc-test-harness.js";

const COMMENT_ID = "0199a1b2-0000-7000-8000-00000000c003";
const ATTACHMENT_ID = "0199a1b2-0000-7000-8000-00000000d004";
const SIGNED_URL =
  "https://comment-files.s3.us-east-1.amazonaws.com/comment-attachments/a?X-Amz-Signature=signed";
const CAPABILITY_URL = /^app:\/\/renderer\/document-assets\/[0-9a-f-]{36}$/;
const ADMISSION = { userId: "user-1", organizationId: "org-1", generation: 1 };

async function bridged(path: string, method: string, data: unknown) {
  const { invoke } = createHarness(
    { getAccountAdmission: () => ADMISSION },
    Response.json({ success: true, data })
  );
  const result = await invoke({
    path,
    method,
    ...(method === "GET" ? {} : { body: "{}" }),
  });
  if (result.kind !== "response") {
    throw new Error(`expected a response, got ${result.message}`);
  }
  return JSON.parse(result.bodyText).data;
}

async function startUpload(): Promise<string> {
  const data = await bridged(
    commentApiPaths.commentAttachments(COMMENT_ID),
    "POST",
    { attachmentId: ATTACHMENT_ID, uploadUrl: SIGNED_URL }
  );
  return data.uploadUrl;
}

function put(url: string, body: BodyInit) {
  return new Request(url, {
    method: "PUT",
    body,
    headers: { "Content-Type": "text/plain" },
  });
}

test("hands the renderer a capability, and main PUTs its bytes to the signed URL", async () => {
  const uploadUrl = await startUpload();
  const storage = vi
    .fn()
    .mockResolvedValue(new Response(null, { status: 200 }));

  const response = await serveDocumentAsset(
    put(uploadUrl, "bytes"),
    {},
    storage
  );

  assert.match(uploadUrl, CAPABILITY_URL);
  assert.equal(response.status, 200);
  assert.equal(storage.mock.calls.length, 1);
  const [target, init] = storage.mock.calls[0];
  assert.equal(target, SIGNED_URL);
  assert.equal(init.method, "PUT");
  assert.equal(init.credentials, "omit");
  assert.equal(init.redirect, "error");
  assert.equal(new TextDecoder().decode(init.body), "bytes");
});

test("refuses a file past its type's ceiling in main, sending nothing", async () => {
  const uploadUrl = await startUpload();
  const storage = vi.fn();

  const response = await serveDocumentAsset(
    put(uploadUrl, new Uint8Array(MAX_ATTACHMENT_FILE_SIZE_BYTES + 1)),
    {},
    storage
  );

  assert.equal(response.status, 413);
  assert.equal(storage.mock.calls.length, 0);
});

test("answers storage's refusal with its own status, so the upload fails", async () => {
  const uploadUrl = await startUpload();
  const storage = vi
    .fn()
    .mockResolvedValue(new Response("denied", { status: 403 }));

  const response = await serveDocumentAsset(
    put(uploadUrl, "bytes"),
    {},
    storage
  );

  assert.equal(response.status, 403);
});

test("sends nothing to a capability main did not mint", async () => {
  const storage = vi.fn();

  const response = await serveDocumentAsset(
    put("app://renderer/document-assets/renderer-chosen", "bytes"),
    {},
    storage
  );

  assert.equal(response.status, 404);
  assert.equal(storage.mock.calls.length, 0);
});

test("leaves the download read's signed URL for the browser hand-off", async () => {
  const data = await bridged(commentApiPaths.attachment(ATTACHMENT_ID), "GET", {
    downloadUrl: SIGNED_URL,
  });

  assert.equal(data.downloadUrl, SIGNED_URL);
});
