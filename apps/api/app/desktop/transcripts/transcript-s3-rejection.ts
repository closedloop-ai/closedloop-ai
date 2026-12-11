import { z } from "zod";

const s3RejectionSchema = z.object({
  $metadata: z.object({ httpStatusCode: z.number().optional() }).optional(),
});

export function isUpstreamS3Rejection(error: unknown): boolean {
  const parsed = s3RejectionSchema.safeParse(error);
  if (!parsed.success) {
    return false;
  }
  const status = parsed.data.$metadata?.httpStatusCode;
  if (status === undefined) {
    return false;
  }
  return status === 429 || status >= 500;
}

const storageNotConfiguredSchema = z.object({
  transcriptStorageNotConfigured: z.literal(true),
});

export function isStorageNotConfiguredError(error: unknown): boolean {
  return storageNotConfiguredSchema.safeParse(error).success;
}
