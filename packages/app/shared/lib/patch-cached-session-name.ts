import { patchCachedArtifactField } from "./patch-cached-artifact-field";

export function patchCachedSessionName<T>(
  value: T,
  sessionId: string,
  name: string
): T {
  return patchCachedArtifactField(value, sessionId, "name", name);
}
