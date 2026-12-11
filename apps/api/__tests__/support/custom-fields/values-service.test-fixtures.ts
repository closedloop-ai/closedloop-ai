import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import type { Mock } from "vitest";
import { vi } from "vitest";

export const TEST_ORG_ID = "org-111";
export const TEST_FIELD_ID = "field-abc";
export const TEST_ENTITY_ID = "feature-xyz";
export const TEST_OPTION_ID = "opt-1";

export type DbMocks = {
  projectFindFirst: Mock;
  artifactFindFirst: Mock;
  customFieldFindFirst: Mock;
  enumOptionFindFirst: Mock;
  enumOptionFindMany: Mock;
  userFindMany: Mock;
  valueUpsert: Mock;
  valueFindMany: Mock;
  valueDeleteMany: Mock;
  settingFindMany: Mock;
  settingDeleteMany: Mock;
};

export function buildFieldRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TEST_FIELD_ID,
    organizationId: TEST_ORG_ID,
    name: "Priority",
    description: null,
    fieldType: CustomFieldType.Enum,
    createdById: "user-1",
    createdAt: new Date("2024-01-01"),
    updatedAt: new Date("2024-01-02"),
    precision: null,
    numberFormat: null,
    currencyCode: null,
    customLabel: null,
    customLabelPosition: null,
    isGlobalToOrg: false,
    entityTypes: [],
    enumOptions: [],
    ...overrides,
  };
}

export function buildValueRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "cfv-1",
    customFieldId: TEST_FIELD_ID,
    organizationId: TEST_ORG_ID,
    entityType: CustomFieldEntityType.Document,
    entityId: TEST_ENTITY_ID,
    textValue: null,
    numberValue: null,
    dateValue: null,
    enumValueId: null,
    multiEnumValueIds: [],
    peopleValueIds: [],
    displayValue: "",
    enumValue: null,
    references: [],
    customField: {
      id: TEST_FIELD_ID,
      name: "Priority",
      fieldType: CustomFieldType.Text,
      showInTable: true,
      enumOptions: [],
    },
    ...overrides,
  };
}

export function buildOption(
  id: string,
  overrides: Record<string, unknown> = {}
) {
  return {
    id,
    customFieldId: TEST_FIELD_ID,
    name: id.toUpperCase(),
    color: "none",
    enabled: true,
    sortOrder: 0,
    ...overrides,
  };
}

export function installDb(
  mockWithDb: Mock,
  overrides: Partial<DbMocks> = {}
): DbMocks {
  const mocks: DbMocks = {
    projectFindFirst: vi.fn().mockResolvedValue({ id: TEST_ENTITY_ID }),
    artifactFindFirst: vi.fn().mockResolvedValue({ id: TEST_ENTITY_ID }),
    customFieldFindFirst: vi.fn().mockResolvedValue(buildFieldRow()),
    enumOptionFindFirst: vi.fn().mockResolvedValue(null),
    enumOptionFindMany: vi.fn().mockResolvedValue([]),
    userFindMany: vi.fn().mockResolvedValue([]),
    valueUpsert: vi.fn().mockResolvedValue(buildValueRow()),
    valueFindMany: vi.fn().mockResolvedValue([]),
    valueDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    settingFindMany: vi.fn().mockResolvedValue([]),
    settingDeleteMany: vi.fn().mockResolvedValue({ count: 0 }),
    ...overrides,
  };

  mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback({
      project: { findFirst: mocks.projectFindFirst },
      artifact: { findFirst: mocks.artifactFindFirst },
      customField: { findFirst: mocks.customFieldFindFirst },
      customFieldEnumOption: {
        findFirst: mocks.enumOptionFindFirst,
        findMany: mocks.enumOptionFindMany,
      },
      customFieldValue: {
        upsert: mocks.valueUpsert,
        findMany: mocks.valueFindMany,
        deleteMany: mocks.valueDeleteMany,
      },
      customFieldSetting: {
        findMany: mocks.settingFindMany,
        deleteMany: mocks.settingDeleteMany,
      },
      user: { findMany: mocks.userFindMany },
    })
  );

  return mocks;
}

export function upsertCreateArg(valueUpsert: Mock): Record<string, unknown> {
  return valueUpsert.mock.calls[0][0].create;
}

export function buildSettingFieldRelation() {
  return {
    ...buildFieldRow(),
    showInTable: true,
    isSearchable: false,
    isSortable: false,
    entityTypes: [],
  };
}
