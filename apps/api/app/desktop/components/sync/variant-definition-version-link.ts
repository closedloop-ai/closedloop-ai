import type { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { Prisma, type TransactionClient } from "@repo/database";
import { ensureDefinitionVersions } from "@/app/definition-registry/service";

export type VariantDefinitionRow = {
  organizationId: string;
  componentKind: string;
  componentKey: string;
  source: string;
  contentHash: string;
  content: string;
  format: string;
  firstSeenAt: Date | null;
  lastSeenAt: Date | null;
  fingerprintKind: AgentComponentKind;
  definitionKind: AgentComponentKind;
};

export async function linkVariantDefinitionVersions(
  db: TransactionClient,
  rows: readonly VariantDefinitionRow[]
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  const versionIds = await ensureDefinitionVersions(
    db,
    rows.flatMap((row) =>
      [row.firstSeenAt, row.lastSeenAt].map((observedAt) => ({
        organizationId: row.organizationId,
        componentKind: row.fingerprintKind,
        storedComponentKind: row.definitionKind,
        content: row.content,
        format: row.format,
        observedAt: observedAt ?? undefined,
      }))
    )
  );
  const values = rows.flatMap((row, index) => {
    const definitionVersionId = versionIds[index * 2];
    return definitionVersionId
      ? [
          Prisma.sql`(${row.organizationId}::uuid, ${row.componentKind}::text,
          ${row.componentKey}::text, ${row.source}::text,
          ${row.contentHash}::text, ${definitionVersionId}::uuid)`,
        ]
      : [];
  });
  if (values.length === 0) {
    return;
  }
  await db.$executeRaw(Prisma.sql`
    UPDATE agent_component_versions AS versions
    SET definition_version_id = v.definition_version_id, updated_at = NOW()
    FROM (VALUES ${Prisma.join(values)}) AS v(organization_id, component_kind,
      component_key, source, content_hash, definition_version_id)
    WHERE versions.organization_id = v.organization_id
      AND versions.component_kind = v.component_kind
      AND versions.component_key = v.component_key
      AND versions.source = v.source
      AND versions.content_hash = v.content_hash
      AND versions.definition_version_id IS NULL
  `);
}
