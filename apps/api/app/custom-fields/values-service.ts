import type {
  AttachCustomFieldInput,
  CustomFieldSettingWithOptions,
  CustomFieldValueDetail,
  CustomFieldWithOptions,
  LabelPosition,
} from "@repo/api/src/types/custom-field";
import {
  CustomFieldEntityType,
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import type { Result } from "@repo/api/src/types/result";
import type { BasicUser } from "@repo/api/src/types/user";
import {
  ArtifactType,
  type Prisma,
  type TransactionClient,
  withDb,
} from "@repo/database";
import {
  type RecordWriteInTransaction,
  writeInShape,
} from "@/lib/record-write-in-transaction";
import type { ArtifactCustomFieldValueError } from "./artifact-custom-field-value-contract";
import { artifactCustomFieldValueResult } from "./artifact-custom-field-value-result";
import { EntityNotFoundError, FieldNotFoundError } from "./custom-field-errors";
import { resolvePeopleMap } from "./people-resolution";
import { customFieldProjectCascade } from "./project-field-cascade";
import {
  isReferenceFieldType,
  normalizeReferenceIds,
  replaceReferenceRows,
  resolveAndValidateReferenceTargets,
  validateReferenceTargets,
} from "./reference-targets";
import {
  coerceCustomFieldDurationMs,
  computeDisplayValue,
  InvalidFieldValueError,
  validateValueType,
} from "./utils";
import {
  SETTING_WITH_FIELD_INCLUDE,
  toSettingWithOptions,
  toValueDetail,
  VALUE_WITH_ENUM_INCLUDE,
} from "./value-projections";

export const customFieldValuesService = {
  async attachField(
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string,
    input: AttachCustomFieldInput,
    recordWrite?: RecordWriteInTransaction<{ id: string }>
  ): Promise<CustomFieldSettingWithOptions> {
    await verifyEntityExists(entityType, entityId, organizationId);
    await verifyFieldBelongsToOrg(fieldId, organizationId);

    const settingData = {
      customFieldId: fieldId,
      organizationId,
      entityType,
      entityId,
      isImportant: input.isImportant ?? false,
      isRequired: input.isRequired ?? false,
      sortOrder: input.sortOrder ?? 0,
    };

    const setting = await customFieldProjectCascade.runTransaction(
      async (tx) => {
        const created = await tx.customFieldSetting.create({
          data: settingData,
          include: SETTING_WITH_FIELD_INCLUDE,
        });

        if (entityType === CustomFieldEntityType.Project) {
          await customFieldProjectCascade.attachToChildren(tx, {
            fieldId,
            organizationId,
            projectId: entityId,
            input,
          });
        }

        await recordWrite?.(tx, { id: created.id });
        return created;
      }
    );

    return toSettingWithOptions(setting);
  },

  async detachField(
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string,
    recordWrite?: RecordWriteInTransaction<{ changed: boolean }>
  ): Promise<void> {
    await verifyEntityExists(entityType, entityId, organizationId);

    const detach = (db: TransactionClient) =>
      db.customFieldSetting.deleteMany({
        where: { customFieldId: fieldId, entityType, entityId, organizationId },
      });
    await writeInShape(recordWrite, {
      unrecorded: () => withDb(detach),
      recorded: (record) =>
        withDb.tx(async (db) => {
          const removed = await detach(db);
          await record(db, { changed: removed.count > 0 });
          return removed;
        }),
    });
  },

  listSettings(
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string
  ): Promise<CustomFieldSettingWithOptions[]> {
    return withDb(async (db) => {
      const settings = await db.customFieldSetting.findMany({
        where: { entityType, entityId, organizationId },
        include: SETTING_WITH_FIELD_INCLUDE,
        orderBy: { sortOrder: "asc" },
      });
      return settings.map(toSettingWithOptions);
    });
  },

  getValuesForEntity(
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string | string[],
    organizationId: string
  ): Promise<CustomFieldValueDetail[]> {
    return withDb(async (db) => {
      const whereEntityId = Array.isArray(entityId)
        ? { in: entityId }
        : entityId;

      const rows = await db.customFieldValue.findMany({
        where: {
          entityType,
          entityId: whereEntityId,
          organizationId,
          customField: {
            OR: [
              { entityTypes: { has: entityType } },
              { entityTypes: { isEmpty: true } },
            ],
          },
        },
        include: VALUE_WITH_ENUM_INCLUDE,
      });

      const allPeopleIds = [
        ...new Set(rows.flatMap((row) => row.peopleValueIds)),
      ];
      const peopleMap = await resolvePeopleMap(allPeopleIds, organizationId);

      return rows.map((row) => toValueDetail(row, peopleMap));
    });
  },

  async setValueForEntity(
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string,
    rawValue: string | number | string[] | null,
    seedId?: string
  ): Promise<CustomFieldValueDetail> {
    const { field, referenceTargetIds, upsertArgs } = await prepareValueWrite(
      fieldId,
      entityType,
      entityId,
      organizationId,
      rawValue,
      seedId
    );

    if (referenceTargetIds === null) {
      const upserted = await withDb((db) =>
        db.customFieldValue.upsert(upsertArgs)
      );
      return toValueDetail(
        upserted,
        await resolvePeopleMap(upserted.peopleValueIds, organizationId)
      );
    }

    const upserted = await withDb.tx(async (tx) => {
      await validateReferenceTargets(
        field,
        referenceTargetIds,
        organizationId,
        entityId,
        tx
      );

      const row = await tx.customFieldValue.upsert(upsertArgs);

      await replaceReferenceRows(tx, row.id, referenceTargetIds);

      return tx.customFieldValue.findUniqueOrThrow({
        where: { id: row.id },
        include: VALUE_WITH_ENUM_INCLUDE,
      });
    });

    return toValueDetail(
      upserted,
      await resolvePeopleMap(upserted.peopleValueIds, organizationId)
    );
  },

  async setValueForEntityInTransaction(
    tx: TransactionClient,
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string,
    rawValue: string | number | string[] | null
  ): Promise<Result<CustomFieldValueDetail, ArtifactCustomFieldValueError>> {
    const preparedResult = await artifactCustomFieldValueResult(() =>
      prepareValueWrite(fieldId, entityType, entityId, organizationId, rawValue)
    );
    if (!preparedResult.ok) {
      return preparedResult;
    }
    const prepared = preparedResult.value;
    if (prepared.referenceTargetIds !== null) {
      const validation = await artifactCustomFieldValueResult(() =>
        validateReferenceTargets(
          prepared.field,
          prepared.referenceTargetIds ?? [],
          organizationId,
          entityId,
          tx
        )
      );
      if (!validation.ok) {
        return validation;
      }
    }
    const upserted = await tx.customFieldValue.upsert(prepared.upsertArgs);
    if (prepared.referenceTargetIds !== null) {
      await replaceReferenceRows(tx, upserted.id, prepared.referenceTargetIds);
      const reread = await tx.customFieldValue.findUniqueOrThrow({
        where: { id: upserted.id },
        include: VALUE_WITH_ENUM_INCLUDE,
      });
      return {
        ok: true,
        value: toValueDetail(
          reread,
          await resolvePeopleMap(reread.peopleValueIds, organizationId)
        ),
      };
    }
    return {
      ok: true,
      value: toValueDetail(
        upserted,
        await resolvePeopleMap(upserted.peopleValueIds, organizationId)
      ),
    };
  },

  async validateValueForEntity(
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string,
    rawValue: string | number | string[] | null
  ): Promise<void> {
    const { field, referenceTargetIds } = await prepareValueWrite(
      fieldId,
      entityType,
      entityId,
      organizationId,
      rawValue
    );

    if (referenceTargetIds !== null) {
      await resolveAndValidateReferenceTargets(
        field,
        referenceTargetIds,
        organizationId,
        entityId
      );
    }
  },

  clearValue(
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string
  ): Promise<void> {
    return withDb(async (db) => {
      await db.customFieldValue.deleteMany({
        where: {
          customFieldId: fieldId,
          entityType,
          entityId,
          organizationId,
        },
      });
    });
  },

  async clearValueInTransaction(
    tx: TransactionClient,
    fieldId: string,
    entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
    entityId: string,
    organizationId: string
  ): Promise<number> {
    const deleted = await tx.customFieldValue.deleteMany({
      where: {
        customFieldId: fieldId,
        entityType,
        entityId,
        organizationId,
      },
    });
    return deleted.count;
  },
};

async function verifyEntityExists(
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  entityId: string,
  organizationId: string
): Promise<void> {
  const exists = await withDb(async (db) => {
    if (entityType === CustomFieldEntityType.Project) {
      const record = await db.project.findFirst({
        where: { id: entityId, organizationId },
        select: { id: true },
      });
      return record !== null;
    }

    const record = await db.artifact.findFirst({
      where: {
        id: entityId,
        organizationId,
        type: getArtifactTypeForEntityType(entityType),
      },
      select: { id: true },
    });
    return record !== null;
  });

  if (!exists) {
    throw new EntityNotFoundError(entityType, entityId);
  }
}

async function verifyFieldBelongsToOrg(
  fieldId: string,
  organizationId: string
): Promise<void> {
  const field = await withDb((db) =>
    db.customField.findFirst({
      where: { id: fieldId, organizationId },
      select: { id: true },
    })
  );

  if (!field) {
    throw new FieldNotFoundError(fieldId);
  }
}

type ValueColumnPayload = {
  textValue: string | null;
  numberValue: number | null;
  dateValue: Date | null;
  enumValueId: string | null;
  multiEnumValueIds: string[];
  peopleValueIds: string[];
};

function buildEmptyPayload(): ValueColumnPayload {
  return {
    textValue: null,
    numberValue: null,
    dateValue: null,
    enumValueId: null,
    multiEnumValueIds: [],
    peopleValueIds: [],
  };
}

type FieldWithEnumOptions = Prisma.CustomFieldGetPayload<{
  include: { enumOptions: true };
}>;

async function buildValuePayload(
  fieldType: string,
  fieldId: string,
  organizationId: string,
  rawValue: string | number | string[] | null
): Promise<{
  payload: ValueColumnPayload;
  peopleById: Map<string, BasicUser>;
}> {
  const payload = buildEmptyPayload();
  let peopleById = new Map<string, BasicUser>();
  if (rawValue === null || rawValue === undefined) {
    return { payload, peopleById };
  }
  if (fieldType === CustomFieldType.Enum) {
    payload.enumValueId = await validateEnumOptionExists(
      fieldId,
      String(rawValue)
    );
  } else if (fieldType === CustomFieldType.MultiEnum) {
    payload.multiEnumValueIds = await validateMultiEnumOptions(
      fieldId,
      rawValue
    );
  } else if (fieldType === CustomFieldType.People) {
    const validated = await validatePeopleIds(organizationId, rawValue);
    payload.peopleValueIds = validated.userIds;
    peopleById = validated.peopleById;
  } else if (fieldType === CustomFieldType.Text) {
    payload.textValue = String(rawValue);
  } else if (fieldType === CustomFieldType.Number) {
    payload.numberValue = Number(rawValue);
  } else if (fieldType === CustomFieldType.Date) {
    payload.dateValue = new Date(String(rawValue));
  }
  return { payload, peopleById };
}

async function validateEnumOptionExists(
  fieldId: string,
  optionId: string
): Promise<string> {
  const option = await withDb((db) =>
    db.customFieldEnumOption.findFirst({
      where: { id: optionId, customFieldId: fieldId },
      select: ENUM_OPTION_VALIDATION_SELECT,
    })
  );
  if (!option) {
    throw new InvalidFieldValueError(
      `Enum option "${optionId}" not found for field "${fieldId}".`
    );
  }
  if (!option.enabled) {
    throw new InvalidFieldValueError(
      `Enum option "${optionId}" is disabled and cannot be set.`
    );
  }
  return optionId;
}

async function validateMultiEnumOptions(
  fieldId: string,
  rawValue: string | number | string[]
): Promise<string[]> {
  const optionIds = distinctIds(rawValue);

  const options = await withDb((db) =>
    db.customFieldEnumOption.findMany({
      where: { id: { in: optionIds }, customFieldId: fieldId },
      select: ENUM_OPTION_VALIDATION_SELECT,
    })
  );

  if (options.length !== optionIds.length) {
    const foundIds = new Set(options.map((o) => o.id));
    const missing = optionIds.filter((id) => !foundIds.has(id));
    throw new InvalidFieldValueError(
      `Enum option(s) "${missing.join(", ")}" not found for field "${fieldId}".`
    );
  }

  const disabledOption = options.find((o) => !o.enabled);
  if (disabledOption) {
    throw new InvalidFieldValueError(
      `Enum option "${disabledOption.id}" is disabled and cannot be set.`
    );
  }

  return optionIds;
}

async function validatePeopleIds(
  organizationId: string,
  rawValue: string | number | string[]
): Promise<{ userIds: string[]; peopleById: Map<string, BasicUser> }> {
  const userIds = distinctIds(rawValue);
  const peopleById = await resolvePeopleMap(userIds, organizationId);
  if (peopleById.size !== userIds.length) {
    throw new InvalidFieldValueError(
      "One or more user IDs are invalid or do not belong to this organization."
    );
  }
  return { userIds, peopleById };
}

function toFieldWithOptions(
  field: FieldWithEnumOptions
): CustomFieldWithOptions {
  return {
    id: field.id,
    organizationId: field.organizationId,
    name: field.name,
    description: field.description,
    fieldType:
      field.fieldType as (typeof CustomFieldType)[keyof typeof CustomFieldType],
    createdById: field.createdById,
    createdAt: field.createdAt,
    updatedAt: field.updatedAt,
    precision: field.precision,
    numberFormat: field.numberFormat as NumberFormat | null,
    currencyCode: field.currencyCode,
    customLabel: field.customLabel,
    customLabelPosition: field.customLabelPosition as LabelPosition | null,
    isGlobalToOrg: field.isGlobalToOrg,
    entityTypes: field.entityTypes,
    referenceTargetSources: field.referenceTargetSources,
    showInTable: field.showInTable,
    isSearchable: field.isSearchable,
    isSortable: field.isSortable,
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

function distinctIds(rawValue: string | number | string[]): string[] {
  const ids = Array.isArray(rawValue) ? rawValue : [String(rawValue)];
  return [...new Set(ids)];
}

function normalizeIdListValue(
  fieldType: string,
  rawValue: string | number | string[] | null
): string | number | string[] | null {
  if (rawValue === null || rawValue === undefined) {
    return rawValue;
  }
  if (
    fieldType === CustomFieldType.MultiEnum ||
    fieldType === CustomFieldType.People
  ) {
    return distinctIds(rawValue);
  }
  return rawValue;
}

function normalizeRawValue(
  fieldType: string,
  numberFormat: NumberFormat | null,
  rawValue: string | number | string[] | null
): string | number | string[] | null {
  if (rawValue === null || rawValue === undefined) {
    return rawValue;
  }
  if (
    fieldType === CustomFieldType.Number &&
    numberFormat === NumberFormat.Duration &&
    !Array.isArray(rawValue)
  ) {
    return coerceCustomFieldDurationMs(rawValue) ?? rawValue;
  }
  return normalizeIdListValue(fieldType, rawValue);
}

let artifactTypeByEntityType: Record<
  Exclude<CustomFieldEntityType, typeof CustomFieldEntityType.Project>,
  ArtifactType
> | null = null;

function getArtifactTypeForEntityType(
  entityType: Exclude<
    CustomFieldEntityType,
    typeof CustomFieldEntityType.Project
  >
): ArtifactType {
  artifactTypeByEntityType ??= {
    [CustomFieldEntityType.Document]: ArtifactType.DOCUMENT,
    [CustomFieldEntityType.Session]: ArtifactType.SESSION,
    [CustomFieldEntityType.Branch]: ArtifactType.BRANCH,
  };
  return artifactTypeByEntityType[entityType];
}

async function prepareValueWrite(
  fieldId: string,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  entityId: string,
  organizationId: string,
  rawValue: string | number | string[] | null,
  seedId?: string
) {
  await verifyEntityExists(entityType, entityId, organizationId);

  const field = await withDb((db) =>
    db.customField.findFirst({
      where: { id: fieldId, organizationId },
      include: { enumOptions: { orderBy: { sortOrder: "asc" } } },
    })
  );

  if (!field) {
    throw new FieldNotFoundError(fieldId);
  }

  assertFieldAppliesToEntityType(field.entityTypes, entityType, fieldId);

  const fieldType =
    field.fieldType as (typeof CustomFieldType)[keyof typeof CustomFieldType];

  validateValueType(
    fieldType,
    rawValue,
    field.numberFormat as NumberFormat | null
  );

  const normalizedValue = normalizeRawValue(
    field.fieldType,
    field.numberFormat as NumberFormat | null,
    rawValue
  );

  const referenceTargetIds = isReferenceFieldType(fieldType)
    ? normalizeReferenceIds(fieldType, normalizedValue ?? [])
    : null;

  const { payload: valuePayload, peopleById } = await buildValuePayload(
    field.fieldType,
    fieldId,
    organizationId,
    normalizedValue
  );

  const displayValue = await computeDisplayValue(
    toFieldWithOptions(field),
    normalizedValue,
    undefined,
    peopleById
  );

  const upsertData = { ...valuePayload, displayValue };

  const upsertArgs = {
    where: {
      customFieldId_entityType_entityId: {
        customFieldId: fieldId,
        entityType,
        entityId,
      },
    },
    create: {
      ...(seedId === undefined ? {} : { id: seedId }),
      customFieldId: fieldId,
      organizationId,
      entityType,
      entityId,
      ...upsertData,
    },
    update: upsertData,
    include: VALUE_WITH_ENUM_INCLUDE,
  };

  return { field, referenceTargetIds, upsertArgs };
}

function assertFieldAppliesToEntityType(
  entityTypes: readonly string[],
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  fieldId: string
): void {
  if (entityTypes.length === 0 || entityTypes.includes(entityType)) {
    return;
  }
  throw new InvalidFieldValueError(
    `Custom field ${fieldId} does not apply to ${entityType}`
  );
}

type EnumOptionValidationRow = {
  id: string;
  enabled: boolean;
};

const ENUM_OPTION_VALIDATION_SELECT = {
  id: true,
  enabled: true,
} as const satisfies Record<keyof EnumOptionValidationRow, true>;
