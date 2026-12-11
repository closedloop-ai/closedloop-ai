import type { Priority } from "@repo/api/src/types/common";
import { patchCachedArtifactField } from "./patch-cached-artifact-field";

export function patchCachedArtifactPriority<T>(
  value: T,
  artifactId: string,
  priority: Priority | null
): T {
  return patchCachedArtifactField(value, artifactId, "priority", priority);
}
