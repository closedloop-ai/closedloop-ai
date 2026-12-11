import type { ApiResult } from "@repo/api/src/types/common";
import type {
  CustomFieldEntityType,
  CustomFieldValueDetail,
} from "@repo/api/src/types/custom-field";
import type { NextResponse } from "next/server";
import { badRequestResponse } from "@/lib/route-utils";
import type { ArtifactCustomFieldValueError } from "./artifact-custom-field-value-contract";
import {
  type ArtifactCustomFieldEntityType,
  type ArtifactCustomFieldWriteContext,
  artifactCustomFieldValueService,
} from "./artifact-custom-field-value-service";
import { InvalidReferenceTargetError } from "./reference-targets";
import { InvalidFieldValueError } from "./utils";
import { customFieldValuesService } from "./values-service";

/**
 * Merges custom field values into an entity response.
 *
 * Fetches all custom field values for the entity and returns the entity spread
 * with a `customFields` array (always present, never undefined).
 *
 * @param entity - The entity to merge custom fields into. Must have an `id` field.
 * @param entityType - The custom field entity type (Project, Workstream, Feature, Artifact).
 * @param organizationId - The organization ID for scoping.
 * @returns The entity spread with `customFields: CustomFieldValueDetail[]`.
 */
export async function mergeCustomFieldsIntoResponse<T extends { id: string }>(
  entity: T,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  organizationId: string
): Promise<T & { customFields: CustomFieldValueDetail[] }> {
  const customFields = await customFieldValuesService.getValuesForEntity(
    entityType,
    entity.id,
    organizationId
  );

  return { ...entity, customFields };
}

export async function validateCustomFieldsFromBody(
  customFieldsInput: Record<string, string | number | string[] | null>,
  entityId: string,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  organizationId: string
): Promise<void> {
  for (const [fieldId, rawValue] of Object.entries(customFieldsInput)) {
    if (rawValue !== null) {
      await customFieldValuesService.validateValueForEntity(
        fieldId,
        entityType,
        entityId,
        organizationId,
        rawValue
      );
    }
  }
}

export async function customFieldsPreflightResponse(
  customFieldsInput:
    | Record<string, string | number | string[] | null>
    | undefined,
  entityId: string,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  organizationId: string
): Promise<NextResponse<ApiResult<never>> | null> {
  if (!customFieldsInput) {
    return null;
  }

  try {
    await validateCustomFieldsFromBody(
      customFieldsInput,
      entityId,
      entityType,
      organizationId
    );
    return null;
  } catch (error) {
    const badRequest = customFieldWriteErrorResponse(error);
    if (badRequest) {
      return badRequest;
    }
    throw error;
  }
}

export function customFieldWriteErrorResponse(
  error: unknown
): NextResponse<ApiResult<never>> | null {
  if (error instanceof InvalidReferenceTargetError) {
    return badRequestResponse(error.message);
  }
  if (error instanceof InvalidFieldValueError) {
    return badRequestResponse(error.message);
  }
  if (error instanceof CustomFieldsRefusedError) {
    return badRequestResponse(error.message);
  }
  return null;
}

export class CustomFieldsRefusedError extends Error {
  constructor(error: ArtifactCustomFieldValueError) {
    super(error.message);
    this.name = "CustomFieldsRefusedError";
  }
}

export async function applyArtifactCustomFieldsInTransaction(
  customFieldsInput: Record<string, string | number | string[] | null>,
  entityId: string,
  entityType: ArtifactCustomFieldEntityType,
  organizationId: string,
  context: ArtifactCustomFieldWriteContext
): Promise<string[]> {
  const movedFieldIds: string[] = [];
  for (const [fieldId, rawValue] of Object.entries(customFieldsInput)) {
    const target = { fieldId, entityType, entityId, organizationId, context };
    let moved: boolean;
    if (rawValue === null) {
      moved = (await artifactCustomFieldValueService.clear(target)).changed;
    } else {
      const result = await artifactCustomFieldValueService.set({
        ...target,
        rawValue,
      });
      if (!result.ok) {
        throw new CustomFieldsRefusedError(result.error);
      }
      moved = result.value.changed;
    }
    if (moved) {
      movedFieldIds.push(fieldId);
    }
  }
  return movedFieldIds;
}

export async function applyCustomFieldsOrErrorResponse(
  customFieldsInput:
    | Record<string, string | number | string[] | null>
    | undefined,
  entityId: string,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  organizationId: string
): Promise<NextResponse<ApiResult<never>> | null> {
  if (!customFieldsInput) {
    return null;
  }

  try {
    await applyCustomFieldsFromBody(
      customFieldsInput,
      entityId,
      entityType,
      organizationId
    );
    return null;
  } catch (error) {
    const badRequest = customFieldWriteErrorResponse(error);
    if (badRequest) {
      return badRequest;
    }
    throw error;
  }
}

async function applyCustomFieldsFromBody(
  customFieldsInput: Record<string, string | number | string[] | null>,
  entityId: string,
  entityType: (typeof CustomFieldEntityType)[keyof typeof CustomFieldEntityType],
  organizationId: string
): Promise<void> {
  for (const [fieldId, rawValue] of Object.entries(customFieldsInput)) {
    if (rawValue === null) {
      await customFieldValuesService.clearValue(
        fieldId,
        entityType,
        entityId,
        organizationId
      );
    } else {
      await customFieldValuesService.setValueForEntity(
        fieldId,
        entityType,
        entityId,
        organizationId,
        rawValue
      );
    }
  }
}
