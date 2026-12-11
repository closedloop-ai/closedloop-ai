import type { JsonObject } from "@repo/api/src/types/common";
import { compactMetadataForPreview } from "@repo/lib/agent-sessions/metadata-preview";

export function sanitizeMetadataForPersist(
  metadata: unknown
): JsonObject | null {
  return compactMetadataForPreview(metadata);
}
