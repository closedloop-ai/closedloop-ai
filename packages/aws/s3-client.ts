import "server-only";
import type { S3ClientConfig } from "@aws-sdk/client-s3";
import { S3Client, StorageClass } from "@aws-sdk/client-s3";
import { getAwsCredentials } from "./credentials";
import { keys } from "./keys";
import { boundedRequestHandler, STREAMING_BOUNDS } from "./request-handler";
import type { S3KeyspacePrefixResolver } from "./s3-keyspace-prefix";
import {
  installKeyspacePrefixMiddleware,
  setKeyspacePrefixResolver,
} from "./s3-keyspace-prefix";

const env = keys();

export const config = {
  FILE_ATTACHMENTS_BUCKET: env.FILE_ATTACHMENTS_BUCKET,
  TRANSCRIPTS_BUCKET: env.TRANSCRIPTS_BUCKET,
  PLUGIN_STORE_BUCKET: env.PLUGIN_STORE_BUCKET,
} as const;

export const ATTACHMENT_DOWNLOAD_CACHE_CONTROL = "private";

export function attachmentCacheExpiresAt(expiresInSeconds: number): Date {
  const ttlSeconds = Math.max(0, Math.floor(expiresInSeconds));
  return new Date(Date.now() + ttlSeconds * 1000);
}

function resolveCredentials(): S3ClientConfig["credentials"] {
  if (env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY) {
    return {
      accessKeyId: env.AWS_ACCESS_KEY_ID,
      secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
    };
  }
  return getAwsCredentials();
}

export const s3Client = new S3Client({
  region: env.AWS_REGION,
  credentials: resolveCredentials(),
  requestHandler: boundedRequestHandler(STREAMING_BOUNDS),
  ...endpointOverride(env.AWS_S3_ENDPOINT),
});

installKeyspacePrefixMiddleware(s3Client);

export const S3_BATCH_DELETE_MAX_KEYS = 1000;

export const INTELLIGENT_TIERING_STORAGE_CLASS =
  StorageClass.INTELLIGENT_TIERING;

export const TRANSCRIPT_STORAGE_CLASS_FIELDS: {
  readonly StorageClass?: StorageClass;
} =
  env.AWS_S3_ENDPOINT === undefined
    ? { StorageClass: INTELLIGENT_TIERING_STORAGE_CLASS }
    : {};

const S3_NO_SUCH_BUCKET_CODE = "NoSuchBucket";

export function isS3NotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const candidate = error as {
    name?: string;
    Code?: string;
    $metadata?: { httpStatusCode?: number };
  };
  if (
    candidate.name === S3_NO_SUCH_BUCKET_CODE ||
    candidate.Code === S3_NO_SUCH_BUCKET_CODE
  ) {
    return false;
  }
  return (
    candidate.name === "NotFound" ||
    candidate.name === "NoSuchKey" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

function endpointOverride(
  endpoint: string | undefined
): Pick<S3ClientConfig, "endpoint" | "forcePathStyle"> {
  if (endpoint === undefined) {
    return {};
  }
  return { endpoint, forcePathStyle: true };
}

export function setS3KeyspacePrefixResolver(
  resolver: S3KeyspacePrefixResolver | null
): void {
  setKeyspacePrefixResolver(resolver);
}
