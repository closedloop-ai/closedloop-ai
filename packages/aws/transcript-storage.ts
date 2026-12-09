import "server-only";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  UploadPartCommand,
  UploadPartCopyCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl as s3GetSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  ATTACHMENT_DOWNLOAD_CACHE_CONTROL,
  attachmentCacheExpiresAt,
  config,
  isS3NotFound,
  S3_BATCH_DELETE_MAX_KEYS,
  s3Client,
  TRANSCRIPT_STORAGE_CLASS_FIELDS,
} from "./s3-client";

export const TRANSCRIPT_CHECKSUM_ALGORITHM = "CRC64NVME" as const;

export const TRANSCRIPT_CONTENT_TYPE = "application/x-ndjson";

const TRANSCRIPT_PRESIGN_TTL_SECONDS = 3600;

function resolveTranscriptsBucket(bucket?: string): string {
  const resolved = bucket || config.TRANSCRIPTS_BUCKET;
  if (!resolved) {
    throw new TranscriptStorageNotConfiguredError(
      "TRANSCRIPTS_BUCKET is not configured"
    );
  }
  return resolved;
}

function encodeCopySource(bucket: string, key: string): string {
  const encodedKey = key.split("/").map(encodeURIComponent).join("/");
  return `${bucket}/${encodedKey}`;
}

export type TranscriptUploadedPart = {
  partNumber: number;
  etag: string;
  size?: number;
  checksumCrc64Nvme?: string;
};

export type TranscriptCompletedPart = {
  partNumber: number;
  etag: string;
  checksumCrc64Nvme?: string;
};

export async function createTranscriptMultipartUpload(
  key: string,
  options: { bucket?: string } = {}
): Promise<{ uploadId: string }> {
  const resolvedBucket = resolveTranscriptsBucket(options.bucket);
  const response = await s3Client.send(
    new CreateMultipartUploadCommand({
      Bucket: resolvedBucket,
      Key: key,
      ContentType: TRANSCRIPT_CONTENT_TYPE,
      ChecksumAlgorithm: TRANSCRIPT_CHECKSUM_ALGORITHM,
      ChecksumType: "FULL_OBJECT",
      ...TRANSCRIPT_STORAGE_CLASS_FIELDS,
    })
  );
  if (!response.UploadId) {
    throw new Error("CreateMultipartUpload did not return an UploadId");
  }
  return { uploadId: response.UploadId };
}

export async function copyTranscriptPart(params: {
  key: string;
  uploadId: string;
  partNumber: number;
  sourceKey: string;
  ifMatchEtag: string;
  bucket?: string;
}): Promise<{ partNumber: number; etag: string; checksumCrc64Nvme?: string }> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  const response = await s3Client.send(
    new UploadPartCopyCommand({
      Bucket: resolvedBucket,
      Key: params.key,
      UploadId: params.uploadId,
      PartNumber: params.partNumber,
      CopySource: encodeCopySource(resolvedBucket, params.sourceKey),
      CopySourceIfMatch: params.ifMatchEtag,
    })
  );
  const etag = response.CopyPartResult?.ETag;
  if (!etag) {
    throw new Error("UploadPartCopy did not return an ETag");
  }
  return {
    partNumber: params.partNumber,
    etag,
    checksumCrc64Nvme: response.CopyPartResult?.ChecksumCRC64NVME,
  };
}

export async function presignTranscriptUploadPart(params: {
  key: string;
  uploadId: string;
  partNumber: number;
  expiresIn?: number;
  bucket?: string;
}): Promise<string> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  const command = new UploadPartCommand({
    Bucket: resolvedBucket,
    Key: params.key,
    UploadId: params.uploadId,
    PartNumber: params.partNumber,
  });
  return await s3GetSignedUrl(s3Client, command, {
    expiresIn: params.expiresIn ?? TRANSCRIPT_PRESIGN_TTL_SECONDS,
  });
}

export const S3_CHECKSUM_CRC64NVME_HEADER = "x-amz-checksum-crc64nvme";

export async function presignTranscriptPutObject(params: {
  key: string;
  checksumCrc64Nvme: string;
  expiresIn?: number;
  bucket?: string;
}): Promise<string> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  const command = new PutObjectCommand({
    Bucket: resolvedBucket,
    Key: params.key,
    ContentType: TRANSCRIPT_CONTENT_TYPE,
    ChecksumCRC64NVME: params.checksumCrc64Nvme,
    ...TRANSCRIPT_STORAGE_CLASS_FIELDS,
  });
  return await s3GetSignedUrl(s3Client, command, {
    expiresIn: params.expiresIn ?? TRANSCRIPT_PRESIGN_TTL_SECONDS,
    unhoistableHeaders: new Set([S3_CHECKSUM_CRC64NVME_HEADER]),
  });
}

export async function listTranscriptParts(params: {
  key: string;
  uploadId: string;
  bucket?: string;
}): Promise<TranscriptUploadedPart[]> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  const parts: TranscriptUploadedPart[] = [];
  let partNumberMarker: string | undefined;
  do {
    const response = await s3Client.send(
      new ListPartsCommand({
        Bucket: resolvedBucket,
        Key: params.key,
        UploadId: params.uploadId,
        PartNumberMarker: partNumberMarker,
      })
    );
    for (const part of response.Parts ?? []) {
      if (part.PartNumber != null && part.ETag) {
        parts.push({
          partNumber: part.PartNumber,
          etag: part.ETag,
          size: part.Size,
          checksumCrc64Nvme: part.ChecksumCRC64NVME,
        });
      }
    }
    partNumberMarker = response.IsTruncated
      ? response.NextPartNumberMarker
      : undefined;
  } while (partNumberMarker);
  return parts;
}

export async function completeTranscriptMultipartUpload(params: {
  key: string;
  uploadId: string;
  parts: TranscriptCompletedPart[];
  checksumCrc64Nvme?: string;
  ifMatchEtag?: string;
  bucket?: string;
}): Promise<{ etag?: string; checksumCrc64Nvme?: string }> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  const orderedParts = [...params.parts]
    .sort((a, b) => a.partNumber - b.partNumber)
    .map((part) => ({
      PartNumber: part.partNumber,
      ETag: part.etag,
      ...(part.checksumCrc64Nvme
        ? { ChecksumCRC64NVME: part.checksumCrc64Nvme }
        : {}),
    }));
  const response = await s3Client.send(
    new CompleteMultipartUploadCommand({
      Bucket: resolvedBucket,
      Key: params.key,
      UploadId: params.uploadId,
      MultipartUpload: { Parts: orderedParts },
      ...(params.checksumCrc64Nvme
        ? {
            ChecksumCRC64NVME: params.checksumCrc64Nvme,
            ChecksumType: "FULL_OBJECT" as const,
          }
        : {}),
      ...(params.ifMatchEtag ? { IfMatch: params.ifMatchEtag } : {}),
    })
  );
  return {
    etag: response.ETag,
    checksumCrc64Nvme: response.ChecksumCRC64NVME,
  };
}

export async function headTranscriptObject(
  key: string,
  bucket?: string
): Promise<{
  byteSize?: number;
  etag?: string;
  checksumCrc64Nvme?: string;
} | null> {
  const resolvedBucket = resolveTranscriptsBucket(bucket);
  try {
    const response = await s3Client.send(
      new HeadObjectCommand({
        Bucket: resolvedBucket,
        Key: key,
        ChecksumMode: "ENABLED",
      })
    );
    return {
      byteSize: response.ContentLength,
      etag: response.ETag,
      checksumCrc64Nvme: response.ChecksumCRC64NVME,
    };
  } catch (error) {
    if (isS3NotFound(error)) {
      return null;
    }
    throw error;
  }
}

export async function abortTranscriptMultipartUpload(params: {
  key: string;
  uploadId: string;
  bucket?: string;
}): Promise<void> {
  const resolvedBucket = resolveTranscriptsBucket(params.bucket);
  await s3Client.send(
    new AbortMultipartUploadCommand({
      Bucket: resolvedBucket,
      Key: params.key,
      UploadId: params.uploadId,
    })
  );
}

export async function deleteTranscriptObjects(
  keys: string[],
  bucket?: string
): Promise<void> {
  if (keys.length === 0) {
    return;
  }
  const resolvedBucket = resolveTranscriptsBucket(bucket);
  const failedKeys: string[] = [];
  for (let i = 0; i < keys.length; i += S3_BATCH_DELETE_MAX_KEYS) {
    const chunk = keys.slice(i, i + S3_BATCH_DELETE_MAX_KEYS);
    try {
      const response = await s3Client.send(
        new DeleteObjectsCommand({
          Bucket: resolvedBucket,
          Delete: { Objects: chunk.map((Key) => ({ Key })), Quiet: true },
        })
      );
      for (const err of response.Errors ?? []) {
        if (err.Key) {
          failedKeys.push(err.Key);
        }
      }
    } catch {
      failedKeys.push(...chunk);
    }
  }
  if (failedKeys.length > 0) {
    throw new Error(
      `DeleteObjects failed for ${failedKeys.length} transcript object(s) out of ${keys.length} total`
    );
  }
}

export async function getSignedTranscriptDownloadUrl(
  key: string,
  options: { expiresIn: number; bucket?: string }
): Promise<string> {
  const resolvedBucket = resolveTranscriptsBucket(options.bucket);
  const command = new GetObjectCommand({
    Bucket: resolvedBucket,
    Key: key,
    ResponseCacheControl: ATTACHMENT_DOWNLOAD_CACHE_CONTROL,
    ResponseExpires: attachmentCacheExpiresAt(options.expiresIn),
  });
  return await s3GetSignedUrl(s3Client, command, {
    expiresIn: options.expiresIn,
  });
}

export async function getTranscriptObjectBytesRange(
  key: string,
  maxBytes: number,
  bucket?: string
): Promise<Buffer | null> {
  const resolvedBucket = resolveTranscriptsBucket(bucket);
  const lastByte = Math.max(1, Math.floor(maxBytes)) - 1;
  try {
    const response = await s3Client.send(
      new GetObjectCommand({
        Bucket: resolvedBucket,
        Key: key,
        Range: `bytes=0-${lastByte}`,
      })
    );
    const bytes = await response.Body?.transformToByteArray();
    if (!bytes) {
      return null;
    }
    return Buffer.from(bytes);
  } catch (error) {
    if (isS3NotFound(error)) {
      return null;
    }
    throw error;
  }
}

export class TranscriptStorageNotConfiguredError extends Error {
  readonly transcriptStorageNotConfigured = true as const;

  constructor(message: string) {
    super(message);
    this.name = "TranscriptStorageNotConfiguredError";
  }
}
