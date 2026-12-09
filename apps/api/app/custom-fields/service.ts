import type {
  CreateCustomFieldInput,
  CustomFieldWithOptions,
  UpdateCustomFieldInput,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  MAX_CUSTOM_FIELDS_PER_ORG,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { resolveServedCustomFieldFilterOperators } from "@repo/api/src/types/custom-field-capabilities";
import type { TransactionClient } from "@repo/database";
import { Prisma, withDb } from "@repo/database";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { getPrismaErrorCode, isUnknownEnumValueError } from "@/lib/db-utils";
import { fieldsThatMoved } from "@/lib/operation-receipts/changed-fields";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import {
  CUSTOM_FIELD_UPDATE_FIELDS,
  CUSTOM_FIELD_UPDATE_SELECT,
} from "./custom-field-definition-receipt";
import { isReferenceFieldType } from "./reference-targets";
import { reportUnreadableCustomField } from "./unreadable-field-telemetry";
import {
  computeDisplayValue,
  MAX_ENUM_OPTIONS_PER_FIELD,
  validateFieldNameNotReserved,
  validateValueType,
} from "./utils";

export class DuplicateNameError extends Error {
  constructor(name: string) {
    super(
      `A custom field named "${name}" already exists in this organization.`
    );
    this.name = "DuplicateNameError";
  }
}

export const customFieldsService = {
  async createField(
    organizationId: string,
    userId: string,
    input: CreateCustomFieldInput,
    recordWrite?: RecordWriteInTransaction<{ id: string }>
  ): Promise<CustomFieldWithOptions> {
    const { enumOptions, ...fieldData } = input;

    if (input.entityTypes && input.entityTypes.length > 0) {
      validateFieldNameNotReserved(input.name, input.entityTypes);
    }

    if (
      input.enumOptions &&
      input.enumOptions.length > MAX_ENUM_OPTIONS_PER_FIELD
    ) {
      throw new Error(
        `Custom field has reached the maximum of ${MAX_ENUM_OPTIONS_PER_FIELD} enum options.`
      );
    }

    try {
      const field = await withDb.tx(async (tx) => {
        const count = await tx.customField.count({
          where: { organizationId },
        });
        if (count >= MAX_CUSTOM_FIELDS_PER_ORG) {
          throw new Error(
            `Organization has reached the maximum of ${MAX_CUSTOM_FIELDS_PER_ORG} custom field definitions.`
          );
        }

        const created = await tx.customField.create({
          data: {
            ...fieldData,
            organizationId,
            createdById: userId,
            ...(enumOptions && enumOptions.length > 0
              ? {
                  enumOptions: {
                    create: enumOptions.map((opt, index) => ({
                      name: opt.name,
                      color: opt.color ?? "none",
                      enabled: opt.enabled ?? true,
                      sortOrder: opt.sortOrder ?? index,
                    })),
                  },
                }
              : {}),
          },
          include: CUSTOM_FIELD_WITH_OPTIONS_INCLUDE,
        });

        await recordWrite?.(tx, created);
        return created;
      });

      return toCustomField(field);
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2002") {
        throw new DuplicateNameError(input.name);
      }
      throw error;
    }
  },

  async findByOrg(organizationId: string): Promise<CustomFieldWithOptions[]> {
    try {
      const fields = await withDb((db) =>
        db.customField.findMany({
          where: { organizationId },
          include: CUSTOM_FIELD_WITH_OPTIONS_INCLUDE,
          orderBy: { createdAt: "asc" },
        })
      );
      return fields.map(toCustomField);
    } catch (error) {
      if (!isUnknownEnumValueError(error)) {
        throw error;
      }
      return await findReadableFieldsByOrg(organizationId);
    }
  },

  async findById(
    id: string,
    organizationId: string
  ): Promise<CustomFieldWithOptions | null> {
    const field = await withDb((db) =>
      db.customField.findFirst({
        where: { id, organizationId },
        include: CUSTOM_FIELD_WITH_OPTIONS_INCLUDE,
      })
    );
    return field ? toCustomField(field) : null;
  },

  async updateField(
    id: string,
    organizationId: string,
    input: Omit<UpdateCustomFieldInput, "id">,
    recordWrite?: RecordWriteInTransaction<{ changedFields: string[] }>
  ): Promise<CustomFieldWithOptions> {
    try {
      const field = await withDb.tx(async (tx) => {
        const needsExisting =
          recordWrite !== undefined ||
          Boolean(input.name || input.entityTypes) ||
          input.numberFormat !== undefined ||
          input.referenceTargetSources !== undefined;
        const existing = needsExisting
          ? await tx.customField.findFirst({
              where: { id, organizationId },
              select: CUSTOM_FIELD_UPDATE_SELECT,
            })
          : null;

        if ((input.name || input.entityTypes) && existing) {
          const nameToCheck = input.name ?? existing.name;
          const typesToCheck = input.entityTypes ?? existing.entityTypes;
          validateFieldNameNotReserved(nameToCheck, typesToCheck);
        }

        if (
          input.referenceTargetSources !== undefined &&
          existing &&
          !isReferenceFieldType(existing.fieldType as CustomFieldType)
        ) {
          throw new IncompatibleReferenceSourcesError(
            existing.fieldType as CustomFieldType
          );
        }
        const formatChanged =
          input.numberFormat !== undefined &&
          input.numberFormat !== existing?.numberFormat;

        const updated = await tx.customField.update({
          where: { id, organizationId },
          data: {
            name: input.name,
            description: input.description,
            precision: input.precision,
            numberFormat: input.numberFormat,
            currencyCode: input.currencyCode,
            customLabel: input.customLabel,
            customLabelPosition: input.customLabelPosition,
            entityTypes: input.entityTypes,
            referenceTargetSources: input.referenceTargetSources,
            showInTable: input.showInTable,
            isSearchable: input.isSearchable,
            isSortable: input.isSortable,
          },
          include: CUSTOM_FIELD_WITH_OPTIONS_INCLUDE,
        });

        if (formatChanged) {
          await rewriteNumberDisplayValues(tx, updated, organizationId);
        }

        await recordWrite?.(tx, {
          changedFields: fieldsThatMoved(
            CUSTOM_FIELD_UPDATE_FIELDS,
            input,
            existing ?? {},
            updated
          ),
        });
        return updated;
      }, UPDATE_FIELD_TX_OPTIONS);
      return toCustomField(field);
    } catch (error) {
      if (getPrismaErrorCode(error) === "P2002") {
        throw new DuplicateNameError(input.name ?? "");
      }
      throw error;
    }
  },

  deleteField(
    id: string,
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<{ id: string }>
  ): Promise<void> {
    return withDb.tx(async (tx) => {
      await tx.customFieldValue.deleteMany({ where: { customFieldId: id } });
      await tx.customFieldSetting.deleteMany({ where: { customFieldId: id } });
      await tx.customFieldEnumOption.deleteMany({
        where: { customFieldId: id },
      });
      await tx.customField.delete({ where: { id, organizationId } });
      await recordWrite?.(tx, { id });
    }, DELETE_FIELD_TX_OPTIONS);
  },
};

export const DELETE_FIELD_TX_OPTIONS = {
  maxWait: 5000,
  timeout: 30_000,
} as const;

const CUSTOM_FIELD_WITH_OPTIONS_INCLUDE = {
  enumOptions: {
    orderBy: { sortOrder: "asc" as const },
  },
} as const;

type CustomFieldFromDb = Prisma.CustomFieldGetPayload<{
  include: typeof CUSTOM_FIELD_WITH_OPTIONS_INCLUDE;
}>;

function toCustomField(field: CustomFieldFromDb): CustomFieldWithOptions {
  return {
    id: field.id,
    organizationId: field.organizationId,
    name: field.name,
    description: field.description,
    fieldType: field.fieldType,
    createdById: field.createdById,
    createdAt: field.createdAt,
    updatedAt: field.updatedAt,
    precision: field.precision,
    numberFormat: field.numberFormat,
    currencyCode: field.currencyCode,
    customLabel: field.customLabel,
    customLabelPosition: field.customLabelPosition,
    isGlobalToOrg: field.isGlobalToOrg,
    entityTypes: field.entityTypes,
    referenceTargetSources: field.referenceTargetSources,
    showInTable: field.showInTable,
    isSearchable: field.isSearchable,
    isSortable: field.isSortable,
    filterOperators: resolveServedCustomFieldFilterOperators(field.fieldType),
    enumOptions: field.enumOptions.map((opt) => ({
      id: opt.id,
      customFieldId: opt.customFieldId,
      name: opt.name,
      color: opt.color,
      enabled: opt.enabled,
      sortOrder: opt.sortOrder,
    })),
  };
}

const UPDATE_FIELD_TX_OPTIONS = {
  maxWait: 5000,
  timeout: 30_000,
} as const;

export class IncompatibleNumberFormatError extends Error {
  constructor(
    numberFormat: NumberFormat,
    invalidCount: number,
    sample: string
  ) {
    super(
      `Cannot change this field to ${numberFormat}: ${invalidCount} stored value(s) are not valid under it (for example ${sample}). Correct or clear those values first.`
    );
    this.name = "IncompatibleNumberFormatError";
  }
}

async function rewriteNumberDisplayValues(
  tx: TransactionClient,
  field: CustomFieldFromDb,
  organizationId: string
): Promise<void> {
  if (field.fieldType !== CustomFieldType.Number) {
    return;
  }

  const rows = await tx.customFieldValue.findMany({
    where: {
      customFieldId: field.id,
      organizationId,
      numberValue: { not: null },
    },
    select: { numberValue: true },
    distinct: ["numberValue"],
  });

  const format = field.numberFormat ?? null;
  const invalid: number[] = [];
  for (const row of rows) {
    if (row.numberValue === null) {
      continue;
    }
    try {
      validateValueType(CustomFieldType.Number, row.numberValue, format);
    } catch {
      invalid.push(row.numberValue);
    }
  }
  if (invalid.length > 0) {
    throw new IncompatibleNumberFormatError(
      format ?? NumberFormat.None,
      invalid.length,
      String(invalid[0])
    );
  }

  const fieldWithOptions = toCustomField(field);
  const pairs = await Promise.all(
    rows
      .filter(
        (row): row is { numberValue: number } =>
          typeof row.numberValue === "number"
      )
      .map(async (row) => ({
        numberValue: row.numberValue,
        displayValue: await computeDisplayValue(
          fieldWithOptions,
          row.numberValue
        ),
      }))
  );

  if (pairs.length === 0) {
    return;
  }

  await writeNumberDisplayValues(tx, field.id, organizationId, pairs);
}

type NumberDisplayPair = {
  numberValue: number;
  displayValue: string;
};

function writeNumberDisplayValues(
  tx: TransactionClient,
  customFieldId: string,
  organizationId: string,
  pairs: NumberDisplayPair[]
): Promise<number> {
  const updatedAt = new Date();
  return tx.$executeRaw(Prisma.sql`
    UPDATE "custom_field_values" AS cfv
    SET "display_value" = data.display_value,
        -- timestamp WITHOUT time zone holding UTC, matching what Prisma writes.
        "updated_at" = ${updatedAt}::timestamp
    FROM unnest(
           ${pairs.map((pair) => pair.numberValue)}::double precision[],
           ${pairs.map((pair) => pair.displayValue)}::text[]
         ) AS data(number_value, display_value)
    WHERE cfv."custom_field_id" = ${customFieldId}::uuid
      AND cfv."organization_id" = ${organizationId}::uuid
      AND cfv."number_value" = data.number_value
  `);
}

export class IncompatibleReferenceSourcesError extends Error {
  constructor(fieldType: CustomFieldType) {
    super(
      `referenceTargetSources is only valid for REFERENCE and REFERENCE_MULTI fields, not ${fieldType}.`
    );
    this.name = "IncompatibleReferenceSourcesError";
  }
}

async function findReadableFieldsByOrg(
  organizationId: string
): Promise<CustomFieldWithOptions[]> {
  const rows = await withDb((db) =>
    db.customField.findMany({
      where: { organizationId },
      select: { id: true },
      orderBy: { createdAt: "asc" },
    })
  );
  const fields = await mapWithDbConcurrency(rows, async ({ id }) => {
    try {
      const field = await withDb((db) =>
        db.customField.findFirst({
          where: { id, organizationId },
          include: CUSTOM_FIELD_WITH_OPTIONS_INCLUDE,
        })
      );
      return field ? toCustomField(field) : null;
    } catch (error) {
      if (!isUnknownEnumValueError(error)) {
        throw error;
      }
      reportUnreadableCustomField(organizationId, id, error);
      return null;
    }
  });
  return fields.filter((field) => field !== null);
}
