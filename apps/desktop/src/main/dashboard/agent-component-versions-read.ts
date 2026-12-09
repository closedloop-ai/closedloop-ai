import {
  buildComponentVersions,
  type ComponentVersion,
} from "@repo/api/src/types/agent-component";
import type { ComponentSourceProvenance } from "@repo/api/src/types/component-source";
import type { DbHostPrisma } from "../database/prisma-client.js";

type VersionRow = {
  source: string | null;
  content_hash: string;
  content: string;
  format: string | null;
  first_seen_at: string | null;
  last_seen_at: string | null;
};

export async function readComponentVersions(
  prisma: Pick<DbHostPrisma, "client">,
  kind: string,
  key: string | null,
  currentHash: string | null,
  provenance: ComponentSourceProvenance
): Promise<ComponentVersion[]> {
  const normKey = (key ?? "").toLowerCase().trim();
  const rows = await prisma.client.$queryRawUnsafe<VersionRow[]>(
    `SELECT source, content_hash, content, format, first_seen_at, last_seen_at
       FROM agent_component_versions
      WHERE component_kind = ?
        AND lower(trim(component_key)) = ?
      ORDER BY last_seen_at DESC, first_seen_at DESC`,
    kind,
    normKey
  );
  return buildComponentVersions(
    rows.map((r) => ({
      contentHash: r.content_hash,
      source: r.source,
      format: r.format,
      createdAt: r.first_seen_at ?? r.last_seen_at ?? "",
      content: r.content,
    })),
    currentHash,
    provenance
  );
}
