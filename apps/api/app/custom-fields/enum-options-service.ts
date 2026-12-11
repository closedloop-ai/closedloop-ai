import type {
  CreateEnumOptionInput,
  CustomFieldEnumOption,
  UpdateEnumOptionInput,
} from "@repo/api/src/types/custom-field";
import { CustomFieldType } from "@repo/api/src/types/custom-field";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import {
  type RecordWriteInTransaction,
  writeInShape,
  writeRecorded,
} from "@/lib/record-write-in-transaction";
import { ENUM_OPTION_UPDATE_FIELDS } from "./custom-field-definition-receipt";

import { checkOptionLimit, MULTI_ENUM_DISPLAY_SEPARATOR } from "./utils";

export const ENUM_OPTION_UPDATE_TX_OPTIONS = {
  maxWait: 5000,
  timeout: 30_000,
} as const;

async function verifyFieldOwnership(
  customFieldId: string,
  organizationId: string
) {
  const field = await withDb((db) =>
    db.customField.findFirst({
      where: { id: customFieldId, organizationId },
      include: { enumOptions: { orderBy: { sortOrder: "asc" } } },
    })
  );

  if (!field) {
    throw new Error(
      "Custom field not found or does not belong to organization."
    );
  }

  return field;
}

function toEnumOption(row: {
  id: string;
  customFieldId: string;
  name: string;
  color: string;
  enabled: boolean;
  sortOrder: number;
}): CustomFieldEnumOption {
  return {
    id: row.id,
    customFieldId: row.customFieldId,
    name: row.name,
    color: row.color,
    enabled: row.enabled,
    sortOrder: row.sortOrder,
  };
}

export const enumOptionsService = {
  async createEnumOption(
    customFieldId: string,
    organizationId: string,
    input: CreateEnumOptionInput,
    recordWrite?: RecordWriteInTransaction<{ id: string }>
  ): Promise<CustomFieldEnumOption> {
    await verifyFieldOwnership(customFieldId, organizationId);
    await checkOptionLimit(customFieldId);

    const created = await writeRecorded(
      recordWrite,
      () =>
        withDb(async (db) => {
          const currentCount = await db.customFieldEnumOption.count({
            where: { customFieldId },
          });

          return db.customFieldEnumOption.create({
            data: {
              customFieldId,
              name: input.name,
              color: input.color ?? "none",
              enabled: input.enabled ?? true,
              sortOrder: input.sortOrder ?? currentCount,
            },
          });
        }),
      (option) => option
    );

    return toEnumOption(created);
  },

  async updateEnumOption(
    optionId: string,
    customFieldId: string,
    organizationId: string,
    input: UpdateEnumOptionInput,
    recordWrite?: RecordWriteInTransaction<{ changedFields: string[] }>
  ): Promise<CustomFieldEnumOption> {
    const field = await verifyFieldOwnership(customFieldId, organizationId);
    const isRename = input.name !== undefined;

    const updated = await withDb.tx(async (tx) => {
      const previous = recordWrite
        ? await tx.customFieldEnumOption.findFirst({
            where: { id: optionId, customFieldId },
            select: { name: true, color: true, enabled: true },
          })
        : null;
      const option = await tx.customFieldEnumOption.update({
        where: { id: optionId, customFieldId },
        data: {
          ...(input.name === undefined ? {} : { name: input.name }),
          ...(input.color === undefined ? {} : { color: input.color }),
          ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        },
      });

      if (isRename && field.fieldType === CustomFieldType.Enum) {
        await tx.customFieldValue.updateMany({
          where: { customFieldId, organizationId, enumValueId: optionId },
          data: { displayValue: option.name },
        });
      }

      if (isRename && field.fieldType === CustomFieldType.MultiEnum) {
        await updateMultiEnumDisplayValues(
          tx,
          customFieldId,
          organizationId,
          optionId
        );
      }

      await recordWrite?.(tx, {
        changedFields: fieldsThatMoved(
          ENUM_OPTION_UPDATE_FIELDS,
          input,
          previous ?? {},
          option
        ),
      });
      return option;
    }, ENUM_OPTION_UPDATE_TX_OPTIONS);

    return toEnumOption(updated);
  },

  async reorderEnumOptions(
    customFieldId: string,
    organizationId: string,
    orderedOptionIds: string[],
    recordWrite?: RecordWriteInTransaction<{ changed: boolean }>
  ): Promise<void> {
    const field = await verifyFieldOwnership(customFieldId, organizationId);

    const uniqueIds = new Set(orderedOptionIds);
    if (uniqueIds.size !== orderedOptionIds.length) {
      throw new Error("Duplicate option IDs are not allowed in reorder list.");
    }

    if (orderedOptionIds.length !== field.enumOptions.length) {
      throw new Error(
        `Expected ${field.enumOptions.length} option IDs but received ${orderedOptionIds.length}. All options must be included in the reorder list.`
      );
    }

    if (orderedOptionIds.length === 0) {
      return;
    }

    await writeInShape(recordWrite, {
      unrecorded: () =>
        withDb.tx(async (tx) => {
          const valueRows = orderedOptionIds.map(
            (optionId, index) => Prisma.sql`(${optionId}::uuid, ${index}::int)`
          );
          await tx.$executeRaw(Prisma.sql`
            UPDATE "custom_field_enum_options"
            SET "sort_order" = data.new_order
            FROM (VALUES ${Prisma.join(valueRows)}) AS data(id, new_order)
            WHERE "custom_field_enum_options"."id" = data.id
              AND "custom_field_enum_options"."custom_field_id" = ${customFieldId}::uuid
          `);
        }),
      recorded: (record) =>
        withDb.tx(async (tx) => {
          const moved = await writeEnumOptionOrder(
            tx,
            customFieldId,
            orderedOptionIds
          );
          await record(tx, { changed: moved > 0 });
        }),
    });
  },
};

function updateMultiEnumDisplayValues(
  tx: TransactionClient,
  customFieldId: string,
  organizationId: string,
  optionId: string
): Promise<number> {
  const updatedAt = new Date();
  return tx.$executeRaw(Prisma.sql`
    UPDATE "custom_field_values" AS cfv
    SET "display_value" = COALESCE(
          (
            SELECT string_agg(
                     opt."name",
                     ${MULTI_ENUM_DISPLAY_SEPARATOR}::text
                     ORDER BY selected.ordinality
                   )
            FROM unnest(cfv."multi_enum_value_ids")
                 WITH ORDINALITY AS selected(option_id, ordinality)
            JOIN "custom_field_enum_options" AS opt
              ON opt."id"::text = selected.option_id
             AND opt."custom_field_id" = cfv."custom_field_id"
          ),
          ''
        ),
        -- timestamp WITHOUT time zone holding UTC, matching what Prisma writes.
        "updated_at" = ${updatedAt}::timestamp
    WHERE cfv."custom_field_id" = ${customFieldId}::uuid
      AND cfv."organization_id" = ${organizationId}::uuid
      AND cfv."multi_enum_value_ids" && ARRAY[${optionId}]::text[]
  `);
}

async function writeEnumOptionOrder(
  tx: TransactionClient,
  customFieldId: string,
  orderedOptionIds: string[]
): Promise<number> {
  const valueRows = orderedOptionIds.map(
    (optionId, index) => Prisma.sql`(${optionId}::uuid, ${index}::int)`
  );
  return await tx.$executeRaw(Prisma.sql`
    UPDATE "custom_field_enum_options"
    SET "sort_order" = data.new_order
    FROM (VALUES ${Prisma.join(valueRows)}) AS data(id, new_order)
    WHERE "custom_field_enum_options"."id" = data.id
      AND "custom_field_enum_options"."custom_field_id" = ${customFieldId}::uuid
      AND "custom_field_enum_options"."sort_order" IS DISTINCT FROM data.new_order
  `);
}
