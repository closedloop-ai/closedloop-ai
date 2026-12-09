import { z } from "zod";

export const MEMORY_DOC_SYNC_READY_PREFIX = "doc-sync-memory-ready ";

export const MEMORY_DOC_SYNC_MINT_PATH = "/mint";

export const MEMORY_DOC_SYNC_SEED_PATH = "/seed";
export const MEMORY_DOC_SYNC_SNAPSHOT_PATH = "/snapshot";

const portSchema = z.number().int().min(1).max(65_535);

export const memoryDocSyncReadySchema = z.object({
  docSyncPort: portSchema,
  mintPort: portSchema,
});
export type MemoryDocSyncReady = z.infer<typeof memoryDocSyncReadySchema>;

export const memoryDocSyncMintRequestSchema = z.object({
  organizationId: z.string().min(1),
  slug: z.string().min(1),
});

export const memoryDocSyncSnapshotRequestSchema =
  memoryDocSyncMintRequestSchema;

export const memoryDocSyncSeedRequestSchema =
  memoryDocSyncMintRequestSchema.extend({ markdown: z.string() });

export const memoryDocSyncSnapshotSchema = z.object({
  text: z.string(),
  marks: z.array(z.object({ text: z.string(), types: z.array(z.string()) })),
});
export type MemoryDocSyncSnapshot = z.infer<typeof memoryDocSyncSnapshotSchema>;

export const memoryDocSyncMintResponseSchema = z.object({
  token: z.string().min(1),
  expiresAt: z.number().int().positive(),
});
export type MemoryDocSyncMintResponse = z.infer<
  typeof memoryDocSyncMintResponseSchema
>;

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}
