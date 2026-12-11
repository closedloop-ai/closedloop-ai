import "server-only";
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl as s3GetSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  ATTACHMENT_DOWNLOAD_CACHE_CONTROL,
  attachmentCacheExpiresAt,
  config,
  isS3NotFound,
  S3_BATCH_DELETE_MAX_KEYS,
  s3Client,
} from "./s3-client";

export async function deleteArtifact(
  key: string,
  bucket?: string
): Promise<void> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  await s3Client.send(
    new DeleteObjectCommand({
      Bucket: resolvedBucket,
      Key: key,
    })
  );
}

export async function deleteObjects(
  keys: string[],
  bucket?: string
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  if (keys.length > S3_BATCH_DELETE_MAX_KEYS) {
    throw new Error(
      `deleteObjects accepts at most ${S3_BATCH_DELETE_MAX_KEYS} keys per call (got ${keys.length})`
    );
  }
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  const response = await s3Client.send(
    new DeleteObjectsCommand({
      Bucket: resolvedBucket,
      Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true },
    })
  );

  const errors = response.Errors ?? [];
  if (errors.length > 0) {
    const first = errors[0];
    throw new Error(
      `DeleteObjects failed for ${errors.length} object(s); first: ${first.Key} (${first.Code}: ${first.Message})`
    );
  }
}

export type ListedObject = {
  key: string;
  lastModified?: Date;
  size?: number;
};

export type ListObjectsPage = {
  objects: ListedObject[];
  nextContinuationToken?: string;
};

export async function listObjects(
  options: {
    prefix?: string;
    continuationToken?: string;
    maxKeys?: number;
    bucket?: string;
  } = {}
): Promise<ListObjectsPage> {
  const resolvedBucket = options.bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  const response = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: resolvedBucket,
      Prefix: options.prefix,
      ContinuationToken: options.continuationToken,
      MaxKeys: options.maxKeys,
    })
  );

  const objects: ListedObject[] = (response.Contents ?? [])
    .filter((obj): obj is { Key: string; LastModified?: Date; Size?: number } =>
      Boolean(obj.Key)
    )
    .map((obj) => ({
      key: obj.Key,
      lastModified: obj.LastModified,
      size: obj.Size,
    }));

  return {
    objects,
    nextContinuationToken: response.IsTruncated
      ? response.NextContinuationToken
      : undefined,
  };
}

export async function getSignedDownloadUrl(
  key: string,
  expiresIn = 3600,
  bucket?: string
): Promise<string> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: resolvedBucket,
    Key: key,
    ResponseCacheControl: ATTACHMENT_DOWNLOAD_CACHE_CONTROL,
    ResponseExpires: attachmentCacheExpiresAt(expiresIn),
  });

  return await s3GetSignedUrl(s3Client, command, { expiresIn });
}

export async function getSignedUploadUrl(
  key: string,
  contentType = "application/octet-stream",
  expiresIn = 3600,
  bucket?: string,
  contentLength?: number,
  options?: { bindContentType?: boolean }
): Promise<string> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  const command = new PutObjectCommand({
    Bucket: resolvedBucket,
    Key: key,
    ContentType: contentType,
    ...(contentLength != null && { ContentLength: contentLength }),
  });

  return await s3GetSignedUrl(s3Client, command, {
    expiresIn,
    ...(options?.bindContentType && {
      signableHeaders: new Set(["content-type"]),
    }),
  });
}

export async function putAttachmentObject(params: {
  key: string;
  body: Uint8Array;
  contentType: string;
  contentLength: number;
  bucket?: string;
}): Promise<void> {
  const resolvedBucket = params.bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  await s3Client.send(
    new PutObjectCommand({
      Body: params.body,
      Bucket: resolvedBucket,
      ContentLength: params.contentLength,
      ContentType: params.contentType,
      Key: params.key,
    })
  );
}

export async function headAttachmentObject(
  key: string,
  bucket?: string
): Promise<{ byteSize?: number; etag?: string } | null> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  try {
    const response = await s3Client.send(
      new HeadObjectCommand({ Bucket: resolvedBucket, Key: key })
    );
    return { byteSize: response.ContentLength, etag: response.ETag };
  } catch (error) {
    if (isS3NotFound(error)) {
      return null;
    }
    throw error;
  }
}

export async function headAttachmentsBucket(bucket?: string): Promise<void> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  await s3Client.send(new HeadBucketCommand({ Bucket: resolvedBucket }));
}

export async function getSignedDownloadUrlWithDisposition(
  key: string,
  filename: string,
  expiresIn = 3600,
  bucket?: string
): Promise<string> {
  const resolvedBucket = bucket || config.FILE_ATTACHMENTS_BUCKET;
  if (!resolvedBucket) {
    throw new Error("FILE_ATTACHMENTS_BUCKET is not configured");
  }

  const command = new GetObjectCommand({
    Bucket: resolvedBucket,
    Key: key,
    ResponseContentDisposition: attachmentContentDisposition(filename),
    ResponseCacheControl: ATTACHMENT_DOWNLOAD_CACHE_CONTROL,
    ResponseExpires: attachmentCacheExpiresAt(expiresIn),
  });

  return await s3GetSignedUrl(s3Client, command, { expiresIn });
}

export type CommonPrefixesPage = {
  prefixes: string[];
  nextContinuationToken?: string;
};

export async function listCommonPrefixes(options: {
  prefix: string;
  bucket: string;
  continuationToken?: string;
  maxKeys?: number;
}): Promise<CommonPrefixesPage> {
  const response = await s3Client.send(
    new ListObjectsV2Command({
      Bucket: options.bucket,
      Prefix: options.prefix,
      Delimiter: "/",
      ContinuationToken: options.continuationToken,
      MaxKeys: options.maxKeys,
    })
  );

  return {
    prefixes: (response.CommonPrefixes ?? []).flatMap((entry) =>
      entry.Prefix ? [entry.Prefix] : []
    ),
    nextContinuationToken: response.IsTruncated
      ? response.NextContinuationToken
      : undefined,
  };
}

const HEADER_UNSAFE_FILENAME_CHARS = /["\\\r\n]/g;
const NON_PRINTABLE_ASCII = /[^ -~]/u;
const NON_PRINTABLE_ASCII_GLOBAL = /[^ -~]/gu;
const COMBINING_MARKS = /\p{M}/gu;
const RFC5987_RESERVED = /['()*]/g;

function attachmentContentDisposition(filename: string): string {
  const safeName = filename.replaceAll(HEADER_UNSAFE_FILENAME_CHARS, "");
  if (!NON_PRINTABLE_ASCII.test(safeName)) {
    return `attachment; filename="${safeName}"`;
  }
  const asciiFallback = safeName
    .normalize("NFKD")
    .replaceAll(COMBINING_MARKS, "")
    .replaceAll(NON_PRINTABLE_ASCII_GLOBAL, "_")
    .replaceAll(HEADER_UNSAFE_FILENAME_CHARS, "");
  const encoded = encodeURIComponent(safeName).replaceAll(
    RFC5987_RESERVED,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`
  );
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}

/**
 * Resolves the S3 client's memoized credentials ahead of a presign, so a
 * presign that runs while a database lock is held signs locally and never waits
 * on a credential exchange (e.g. Vercel OIDC to STS).
 */
export async function resolveS3Credentials(): Promise<void> {
  await s3Client.config.credentials();
}
