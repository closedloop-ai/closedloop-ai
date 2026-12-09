import type { Prisma } from "@repo/database";
import { parseProtoSafeJsonObject } from "@/lib/json-schema";
import type { AgentSessionUpsertTx } from "../records";

export async function storeUnresolvedRefs<T>(
  tx: AgentSessionUpsertTx,
  sessionArtifactId: string,
  metadataKey: string,
  isValidRef: (value: unknown) => value is T,
  keyFn: (ref: T) => string,
  newRefs: readonly T[]
): Promise<void> {
  const detail = await tx.sessionDetail.findUnique({
    where: { artifactId: sessionArtifactId },
    select: { metadata: true },
  });
  const currentMetadata = parseProtoSafeJsonObject(detail?.metadata) ?? {};
  const existing = Array.isArray(currentMetadata[metadataKey])
    ? (currentMetadata[metadataKey] as unknown[]).filter(isValidRef)
    : [];
  const seen = new Set(existing.map(keyFn));
  const merged = [...existing];
  let added = false;
  for (const ref of newRefs) {
    const key = keyFn(ref);
    if (!seen.has(key)) {
      merged.push(ref);
      seen.add(key);
      added = true;
    }
  }
  if (!added) {
    return;
  }
  await tx.sessionDetail.update({
    where: { artifactId: sessionArtifactId },
    data: {
      metadata: {
        ...currentMetadata,
        [metadataKey]: merged,
      } as Prisma.InputJsonValue,
    },
    select: { artifactId: true },
  });
}
