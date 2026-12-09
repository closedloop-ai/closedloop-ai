import type { ClairePublishInput } from "@repo/api/src/types/claire";
import {
  SessionMeshPublishOrigin,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { sessionMeshService } from "../service";
import {
  CLAIRE_ANNOUNCEMENT_PREFIX,
  CLAIRE_ARTIFACT_TTL_SECONDS,
} from "./policy";

// sessionMeshWorkspaceValidator caps paths and symbols at 200 entries each, and
// sessionMeshPublishValidator caps the whole message at 128 KiB.
const MESH_WORKSPACE_LIST_LIMIT = 200;
const ANNOUNCEMENT_TARGET_BYTES = 64 * 1024;

type AnnouncementBatch = { paths: string[]; symbols: string[] };

/**
 * Announces a new organization-scoped artifact to relevant live sessions.
 * Targets that exceed one mesh message are split across several messages so
 * every path and symbol still reaches relevance matching.
 */
export async function announceClaireArtifact(input: {
  organizationId: string;
  userId: string;
  artifactId: string;
  expiresAt: Date;
  artifact: ClairePublishInput;
}): Promise<{ messageId: string; deliveries: number } | null> {
  const { artifact } = input;
  const batches = announcementBatches(
    unique([
      ...artifact.workspace.directories,
      ...artifact.sources.map((source) => source.path),
    ]),
    unique(
      artifact.evidence.flatMap((item) =>
        item.symbol === undefined ? [] : [item.symbol]
      )
    )
  );
  try {
    let first: { messageId: string; deliveries: number } | null = null;
    for (const [index, batch] of batches.entries()) {
      const published = await sessionMeshService.publish({
        organizationId: input.organizationId,
        userId: input.userId,
        message: sessionMeshPublishValidator.parse({
          idempotencyKey:
            index === 0
              ? `${CLAIRE_ANNOUNCEMENT_PREFIX}${input.artifactId}`
              : `${CLAIRE_ANNOUNCEMENT_PREFIX}${input.artifactId}:${index}`,
          authorAgentId: artifact.authorAgentId,
          kind: "discovery",
          workspace: {
            repository: artifact.workspace.repository,
            revision: artifact.workspace.revision,
            dirtyStateHash: artifact.workspace.dirtyStateHash,
            configurationHash: artifact.workspace.configurationHash,
            paths: batch.paths,
            symbols: batch.symbols,
          },
          lineage: artifact.lineage,
          summary: artifact.summary,
          context: {
            claire: {
              artifactId: input.artifactId,
              analysisType: artifact.analysis.type,
              analysisVersion: artifact.analysis.version,
              expiresAt: input.expiresAt.toISOString(),
            },
          },
          sensitivity: "normal",
          expiresInSeconds: CLAIRE_ARTIFACT_TTL_SECONDS,
          origin: SessionMeshPublishOrigin.Automatic,
        }),
      });
      if (!published.ok) {
        log.warn("claire_announcement_refused", {
          organizationId: input.organizationId,
          artifactId: input.artifactId,
          reason: published.error,
        });
        return first;
      }
      if (first === null) {
        first = { messageId: published.value.message.id, deliveries: 0 };
        const messageId = first.messageId;
        await withDb((db) =>
          db.claireArtifact.updateMany({
            where: {
              organizationId: input.organizationId,
              id: input.artifactId,
            },
            data: { announcementMessageId: messageId },
          })
        );
      }
      first.deliveries += published.value.deliveries;
    }
    return first;
  } catch (error) {
    log.warn("claire_announcement_failed", {
      organizationId: input.organizationId,
      artifactId: input.artifactId,
      error,
    });
    return null;
  }
}

function announcementBatches(
  paths: readonly string[],
  symbols: readonly string[]
): AnnouncementBatch[] {
  const batches: AnnouncementBatch[] = [{ paths: [], symbols: [] }];
  let bytes = 0;
  const place = (value: string, list: "paths" | "symbols") => {
    const current = batches.at(-1) ?? { paths: [], symbols: [] };
    const size = new TextEncoder().encode(value).byteLength;
    const empty = current.paths.length === 0 && current.symbols.length === 0;
    if (
      !empty &&
      (current[list].length === MESH_WORKSPACE_LIST_LIMIT ||
        bytes + size > ANNOUNCEMENT_TARGET_BYTES)
    ) {
      const next: AnnouncementBatch = { paths: [], symbols: [] };
      next[list].push(value);
      batches.push(next);
      bytes = size;
      return;
    }
    current[list].push(value);
    bytes += size;
  };
  for (const path of paths) {
    place(path, "paths");
  }
  for (const symbol of symbols) {
    place(symbol, "symbols");
  }
  return batches;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}
