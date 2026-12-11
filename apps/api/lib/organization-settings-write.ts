import { Prisma, withDb } from "@repo/database";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";

export async function writeOrganizationSettings(
  statement: Prisma.Sql,
  context: { organizationId: string; subject: string },
  recordWrite?: RecordWriteInTransaction<void>
): Promise<void> {
  await withDb.tx(async (tx) => {
    const updatedRows = await tx.$executeRaw(statement);
    const stampedAt = new Date();

    if (updatedRows === 0) {
      throw new Error(
        organizationSettingsNotPersistedMessage(
          context.subject,
          context.organizationId
        )
      );
    }

    if (updatedRows > 1) {
      throw new Error(
        organizationSettingsRowCountRefusedMessage(
          context.subject,
          context.organizationId,
          updatedRows
        )
      );
    }

    const stampedRows = await tx.$executeRaw`
      UPDATE "organizations"
      SET "updated_at" = GREATEST("updated_at", ${stampedAt})
      WHERE "id" = ${context.organizationId}::uuid
    `;

    if (stampedRows !== 1) {
      throw new Error(
        organizationSettingsRowCountRefusedMessage(
          context.subject,
          context.organizationId,
          stampedRows
        )
      );
    }

    await recordWrite?.(tx, undefined);
  });
}

export function organizationSettingsNotPersistedMessage(
  subject: string,
  organizationId: string
): string {
  return `${subject} was not persisted: organization ${organizationId} not found`;
}

export function organizationSettingsRowCountRefusedMessage(
  subject: string,
  organizationId: string,
  updatedRows: number
): string {
  return `${subject} was refused and rolled back: the settings write for organization ${organizationId} matched ${updatedRows} organization rows, expected exactly 1`;
}

export async function writeOrganizationSettingsKey(
  organizationId: string,
  key: string,
  value: unknown,
  subject: string
): Promise<void> {
  await writeOrganizationSettings(
    Prisma.sql`
      UPDATE "organizations"
      SET "settings" = jsonb_set(
        COALESCE("settings", '{}'::jsonb),
        ARRAY[${key}]::text[],
        ${JSON.stringify(value)}::jsonb,
        true
      ),
      "updated_at" = GREATEST("updated_at", ${new Date()})
      WHERE "id" = ${organizationId}::uuid
    `,
    { organizationId, subject }
  );
}
