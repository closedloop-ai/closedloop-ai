import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

vi.mock("@repo/database", () => ({
  withDb: vi.fn(),
}));

import {
  CustomFieldEntityType,
  CustomFieldType,
  type CustomFieldWithOptions,
  MAX_CUSTOM_FIELDS_PER_ORG,
  NumberFormat,
} from "@repo/api/src/types/custom-field";
import { withDb } from "@repo/database";
import {
  checkFieldLimit,
  checkOptionLimit,
  computeDisplayValue,
  MAX_ENUM_OPTIONS_PER_FIELD,
  ReservedNameError,
  validateFieldNameNotReserved,
} from "../utils";

const mockWithDb = withDb as unknown as Mock;

const TEST_ORG_ID = "org-111";
const TEST_FIELD_ID = "field-abc";
const TEST_OPTION_ID = "opt-1";

function buildField(
  overrides: Partial<CustomFieldWithOptions> = {}
): CustomFieldWithOptions {
  return {
    id: TEST_FIELD_ID,
    organizationId: TEST_ORG_ID,
    name: "Priority",
    description: null,
    fieldType: CustomFieldType.Text,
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
    referenceTargetSources: [],
    showInTable: false,
    isSearchable: false,
    isSortable: false,
    enumOptions: [],
    ...overrides,
  };
}

describe("checkFieldLimit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws when the organization already has 500 custom fields", async () => {
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        customField: {
          count: vi.fn().mockResolvedValue(MAX_CUSTOM_FIELDS_PER_ORG),
        },
      })
    );

    await expect(checkFieldLimit(TEST_ORG_ID)).rejects.toThrow(
      `maximum of ${MAX_CUSTOM_FIELDS_PER_ORG} custom field definitions`
    );
  });

  it("does not throw when the organization has fewer than 500 custom fields", async () => {
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        customField: {
          count: vi.fn().mockResolvedValue(MAX_CUSTOM_FIELDS_PER_ORG - 1),
        },
      })
    );

    await expect(checkFieldLimit(TEST_ORG_ID)).resolves.toBeUndefined();
  });
});

describe("checkOptionLimit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("throws when the custom field already has 100 enum options", async () => {
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        customFieldEnumOption: {
          count: vi.fn().mockResolvedValue(MAX_ENUM_OPTIONS_PER_FIELD),
        },
      })
    );

    await expect(checkOptionLimit(TEST_FIELD_ID)).rejects.toThrow(
      `maximum of ${MAX_ENUM_OPTIONS_PER_FIELD} enum options`
    );
  });

  it("does not throw when the field has fewer than 100 enum options", async () => {
    mockWithDb.mockImplementation((callback: (client: unknown) => unknown) =>
      callback({
        customFieldEnumOption: {
          count: vi.fn().mockResolvedValue(MAX_ENUM_OPTIONS_PER_FIELD - 1),
        },
      })
    );

    await expect(checkOptionLimit(TEST_FIELD_ID)).resolves.toBeUndefined();
  });
});

describe("computeDisplayValue", () => {
  afterEach(() => {
    if (ORIGINAL_TIME_ZONE === undefined) {
      Reflect.deleteProperty(process.env, "TZ");
    } else {
      process.env.TZ = ORIGINAL_TIME_ZONE;
    }
  });

  it("labels a DATE value with its intended calendar day, whatever the server's time zone (ISS-15214)", async () => {
    const field = buildField({ fieldType: CustomFieldType.Date });

    for (const timeZone of ["America/Chicago", "Asia/Tokyo"]) {
      process.env.TZ = timeZone;
      expect(await computeDisplayValue(field, "2026-12-10")).toBe(
        "Dec 10, 2026"
      );
      for (const stored of LOCAL_MIDNIGHTS_OF_DECEMBER_10) {
        expect(await computeDisplayValue(field, stored)).toBe("Dec 10, 2026");
      }
    }
  });

  it("formats a currency NUMBER field with precision 2 as $50,000.00", async () => {
    const field = buildField({
      fieldType: CustomFieldType.Number,
      numberFormat: NumberFormat.Currency,
      currencyCode: "USD",
      precision: 2,
    });

    const result = await computeDisplayValue(field, 50_000);

    expect(result).toBe("$50,000.00");
  });

  it("returns the matching option name for an ENUM field", async () => {
    const enumOption = {
      id: TEST_OPTION_ID,
      customFieldId: TEST_FIELD_ID,
      name: "High",
      color: "red",
      enabled: true,
      sortOrder: 0,
    };
    const field = buildField({
      fieldType: CustomFieldType.Enum,
      enumOptions: [enumOption],
    });

    const result = await computeDisplayValue(field, TEST_OPTION_ID);

    expect(result).toBe("High");
  });

  it("returns empty string for an ENUM field when the option ID is not found", async () => {
    const field = buildField({
      fieldType: CustomFieldType.Enum,
      enumOptions: [],
    });

    const result = await computeDisplayValue(field, "nonexistent-opt");

    expect(result).toBe("");
  });

  it("returns empty string for a null rawValue regardless of field type", async () => {
    const field = buildField({ fieldType: CustomFieldType.Text });

    const result = await computeDisplayValue(field, null);

    expect(result).toBe("");
  });

  it("formats a percentage NUMBER field with precision 1 as 75.0%", async () => {
    const field = buildField({
      fieldType: CustomFieldType.Number,
      numberFormat: NumberFormat.Percentage,
      precision: 1,
    });

    const result = await computeDisplayValue(field, 75);

    expect(result).toBe("75.0%");
  });

  it("joins multiple MULTI_ENUM option names with a comma", async () => {
    const options = [
      {
        id: "opt-a",
        customFieldId: TEST_FIELD_ID,
        name: "Alpha",
        color: "blue",
        enabled: true,
        sortOrder: 0,
      },
      {
        id: "opt-b",
        customFieldId: TEST_FIELD_ID,
        name: "Beta",
        color: "green",
        enabled: true,
        sortOrder: 1,
      },
    ];
    const field = buildField({
      fieldType: CustomFieldType.MultiEnum,
      enumOptions: options,
    });

    const result = await computeDisplayValue(field, ["opt-a", "opt-b"]);

    expect(result).toBe("Alpha, Beta");
  });
});

describe("validateFieldNameNotReserved", () => {
  it("throws ReservedNameError for 'Priority' on PROJECT entity type", () => {
    expect(() =>
      validateFieldNameNotReserved("Priority", [CustomFieldEntityType.Project])
    ).toThrow(ReservedNameError);
  });

  it("is case-insensitive", () => {
    expect(() =>
      validateFieldNameNotReserved("priority", [CustomFieldEntityType.Project])
    ).toThrow(ReservedNameError);

    expect(() =>
      validateFieldNameNotReserved("PRIORITY", [CustomFieldEntityType.Project])
    ).toThrow(ReservedNameError);
  });

  it("throws for 'Status' on FEATURE entity type", () => {
    expect(() =>
      validateFieldNameNotReserved("Status", [CustomFieldEntityType.Document])
    ).toThrow(ReservedNameError);
  });

  it("throws for 'Assignee' on ARTIFACT entity type", () => {
    expect(() =>
      validateFieldNameNotReserved("Assignee", [CustomFieldEntityType.Document])
    ).toThrow(ReservedNameError);
  });

  it("does not throw for a non-reserved name", () => {
    expect(() =>
      validateFieldNameNotReserved("Sprint Points", [
        CustomFieldEntityType.Project,
        CustomFieldEntityType.Document,
      ])
    ).not.toThrow();
  });

  it("does not throw when entityTypes is empty", () => {
    expect(() => validateFieldNameNotReserved("Priority", [])).not.toThrow();
  });

  it("throws when name is reserved on any one of multiple entity types", () => {
    expect(() =>
      validateFieldNameNotReserved("Approver", [
        CustomFieldEntityType.Project,
        CustomFieldEntityType.Document,
      ])
    ).toThrow(ReservedNameError);
  });

  it("includes friendly entity type label in error message", () => {
    expect(() =>
      validateFieldNameNotReserved("Priority", [CustomFieldEntityType.Project])
    ).toThrow("Project");
  });
});

const ORIGINAL_TIME_ZONE = process.env.TZ;
const LOCAL_MIDNIGHTS_OF_DECEMBER_10 = [
  "2026-12-10T00:00:00.000Z",
  "2026-12-10T06:00:00.000Z",
  "2026-12-09T23:00:00.000Z",
  "2026-12-09T15:00:00.000Z",
  "2026-12-09T11:00:00.000Z",
] as const;
