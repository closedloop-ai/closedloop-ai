import { ArtifactType } from "@repo/api/src/types/artifact";
import { sessionMeshLineageValidator } from "@repo/api/src/types/session-mesh";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import type { Prisma } from "@repo/database";
import { z } from "zod";
import { indexKeyCandidates } from "@/lib/index-key-projection";
import { jsonValueSchema } from "@/lib/json-schema";

export const meshSessionIdentitySnapshotValidator = z.object({
  version: z.literal(1),
  userId: z.string().uuid(),
  agentId: z.string().min(1),
  harness: z.string().nullable(),
  externalSessionId: z.string().min(1).nullable(),
  lineage: jsonValueSchema,
  lineageValid: z.boolean(),
});
export type MeshSessionIdentitySnapshot = z.infer<
  typeof meshSessionIdentitySnapshotValidator
>;

export function captureMeshSessionIdentity(input: {
  userId: string;
  agentId: string;
  harness: string | undefined;
  lineage: unknown;
}): MeshSessionIdentitySnapshot {
  const harness = resolveMeshHarness(input.harness, input.agentId);
  const lineage = sessionMeshLineageValidator.safeParse(input.lineage);
  const rawLineage = jsonValueSchema.safeParse(input.lineage);
  let externalSessionId: string | null = null;
  if (harness && lineage.success) {
    externalSessionId = lineage.data.sessionId ?? lineage.data.threadId ?? null;
    if (!externalSessionId && input.agentId.startsWith(`${harness}:`)) {
      externalSessionId = input.agentId.slice(harness.length + 1) || null;
    }
  }
  return {
    version: 1,
    userId: input.userId,
    agentId: input.agentId,
    harness,
    externalSessionId,
    lineage: rawLineage.success ? rawLineage.data : null,
    lineageValid: lineage.success,
  };
}

function resolveMeshHarness(harness: string | undefined, agentId: string) {
  const known = Object.values(SessionMeshHarness).find(
    (value) => value === harness
  );
  if (known) {
    return known;
  }
  if (harness === undefined || harness === "unknown") {
    return (
      Object.values(SessionMeshHarness).find((value) =>
        agentId.startsWith(`${value}:`)
      ) ?? null
    );
  }
  return null;
}

export async function findMeshSessionArtifact(
  db: Prisma.TransactionClient,
  organizationId: string,
  userId: string,
  harness: string,
  externalSessionId: string,
  artifactId?: string
) {
  for (const candidate of indexKeyCandidates(externalSessionId)) {
    const session = await db.sessionDetail.findFirst({
      where: {
        organizationId,
        harness,
        externalSessionId: candidate,
        canonicalCopyId: null,
        artifact: {
          organizationId,
          type: ArtifactType.Session,
          createdById: userId,
        },
        ...(artifactId ? { artifactId } : {}),
      },
      select: { artifactId: true },
      orderBy: { artifactId: "asc" },
    });
    if (session) {
      return session;
    }
  }
  return null;
}

export function isExplicitMeshSessionIdentity(
  snapshot: MeshSessionIdentitySnapshot
): boolean {
  const lineage = sessionMeshLineageValidator.safeParse(snapshot.lineage);
  if (!(lineage.success && snapshot.lineageValid && snapshot.harness)) {
    return false;
  }
  const declared = lineage.data.sessionId ?? lineage.data.threadId;
  return Boolean(declared && declared === snapshot.externalSessionId);
}
