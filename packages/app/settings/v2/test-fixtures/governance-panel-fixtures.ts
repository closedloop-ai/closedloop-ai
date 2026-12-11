import type { CustomFieldWithOptions } from "@repo/api/src/types/custom-field";
import {
  CustomFieldType,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import type { Tag } from "@repo/api/src/types/tag";
import { TagColor } from "@repo/api/src/types/tag";

export const GOVERNANCE_FIXTURE_AUTHOR_ID = "user_ada";

export function buildCustomFieldFixture(
  overrides: Partial<CustomFieldWithOptions> = {}
): CustomFieldWithOptions {
  return {
    createdAt: new Date("2026-08-01T10:00:00.000Z"),
    createdById: GOVERNANCE_FIXTURE_AUTHOR_ID,
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    description: null,
    entityTypes: [],
    enumOptions: [],
    fieldType: CustomFieldType.Text,
    id: "cf_1",
    isGlobalToOrg: false,
    isSearchable: false,
    isSortable: false,
    name: "Customer",
    numberFormat: NumberFormat.None,
    organizationId: "org-1",
    precision: null,
    referenceTargetSources: [],
    showInTable: false,
    updatedAt: new Date("2026-08-01T10:00:00.000Z"),
    ...overrides,
  };
}

export function buildTagFixture(overrides: Partial<Tag> = {}): Tag {
  return {
    color: TagColor.Blue,
    createdAt: new Date("2026-08-01T10:00:00.000Z"),
    createdById: GOVERNANCE_FIXTURE_AUTHOR_ID,
    id: "tag_1",
    name: "Customer request",
    organizationId: "org-1",
    updatedAt: new Date("2026-08-01T10:00:00.000Z"),
    ...overrides,
  };
}
