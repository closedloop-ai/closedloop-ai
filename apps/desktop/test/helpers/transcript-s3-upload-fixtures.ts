import { Readable } from "node:stream";
import {
  createDesktopTranscriptsClient,
  TranscriptSyncClientError,
} from "../../src/main/transcript/desktop-transcripts-client.js";

const PRESIGNED_URL = "https://s3.test/presigned";

const S3_SLOW_DOWN_BODY = "<Error><Code>SlowDown</Code></Error>";

type S3UploadArm = "fullPut" | "part";

export async function s3UploadError(options: {
  status?: number;
  body?: string | null;
  headers?: Record<string, string>;
  arm?: S3UploadArm;
  bodyUnreadable?: boolean;
}): Promise<TranscriptSyncClientError> {
  const status = options.status ?? 503;
  const arm = options.arm ?? "fullPut";
  const response = new Response(
    options.body === undefined ? S3_SLOW_DOWN_BODY : options.body,
    { status, headers: options.headers ?? {} }
  );
  if (options.bodyUnreadable === true) {
    Object.defineProperty(response, "text", {
      value: () => Promise.reject(new Error("body stream already consumed")),
    });
  }
  const client = createDesktopTranscriptsClient({
    fetch: () =>
      Promise.resolve(response) as unknown as ReturnType<typeof fetch>,
    getAccessToken: () => Promise.resolve("token"),
    getApiOrigin: () => "https://api.test",
  });
  try {
    if (arm === "part") {
      await client.uploadPart(PRESIGNED_URL, Readable.from(["bytes"]), 5);
    } else {
      await client.uploadPut(
        PRESIGNED_URL,
        Readable.from(["bytes"]),
        5,
        "crc64"
      );
    }
  } catch (error) {
    if (error instanceof TranscriptSyncClientError) {
      return error;
    }
    throw new Error(
      `the upload path must throw its own typed error, got ${String(error)}`
    );
  }
  throw new Error(`${arm} resolved on an HTTP ${status}`);
}
