import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  withDb: Object.assign(vi.fn(), { tx: vi.fn() }),
}));

vi.mock("@repo/database", () => ({
  withDb: mocks.withDb,
  Prisma: {
    sql: (strings: TemplateStringsArray, ...values: unknown[]) => ({
      strings,
      values,
    }),
    join: (parts: unknown[]) => ({ __join: parts }),
  },
}));

vi.mock("../utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../utils")>()),
  checkOptionLimit: vi.fn().mockResolvedValue(undefined),
  computeDisplayValue: vi.fn().mockResolvedValue(""),
}));

import { CustomFieldType } from "@repo/api/src/types/custom-field";
import {
  ENUM_OPTION_UPDATE_TX_OPTIONS,
  enumOptionsService,
} from "../enum-options-service";
import { MULTI_ENUM_DISPLAY_SEPARATOR } from "../utils";

const mockWithDb = mocks.withDb;

const TEST_ORG_ID = "org-111";
const TEST_FIELD_ID = "field-abc";
const TEST_OPTION_ID = "opt-1";

const MOCK_ENUM_OPTION = {
  id: TEST_OPTION_ID,
  customFieldId: TEST_FIELD_ID,
  name: "High",
  color: "red",
  enabled: true,
  sortOrder: 0,
};

const MOCK_FIELD = {
  id: TEST_FIELD_ID,
  organizationId: TEST_ORG_ID,
  name: "Priority",
  fieldType: CustomFieldType.Enum,
  enumOptions: [MOCK_ENUM_OPTION],
};

const MOCK_SECOND_OPTION = {
  ...MOCK_ENUM_OPTION,
  id: "opt-2",
  name: "Low",
  sortOrder: 1,
};

const MOCK_MULTI_ENUM_FIELD = {
  ...MOCK_FIELD,
  fieldType: CustomFieldType.MultiEnum,
  enumOptions: [MOCK_ENUM_OPTION, MOCK_SECOND_OPTION],
};

type MockCustomField = typeof MOCK_FIELD | typeof MOCK_MULTI_ENUM_FIELD;

function mockUpdateEnumOptionDb(field: MockCustomField) {
  const optionUpdate = vi
    .fn()
    .mockImplementation(({ data }: { data: { name?: string } }) =>
      Promise.resolve({ ...MOCK_ENUM_OPTION, ...data })
    );
  const txValueDelegate = {
    findMany: vi.fn().mockResolvedValue([]),
    update: vi.fn().mockResolvedValue({}),
    updateMany: vi.fn().mockResolvedValue({ count: 0 }),
  };
  const executeRaw = vi.fn().mockResolvedValue(0);

  mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback({ customField: { findFirst: vi.fn().mockResolvedValue(field) } })
  );
  mockWithDb.tx.mockImplementation((callback: (tx: unknown) => unknown) =>
    callback({
      customFieldEnumOption: { update: optionUpdate },
      customFieldValue: txValueDelegate,
      $executeRaw: executeRaw,
    })
  );

  return { optionUpdate, txValueDelegate, executeRaw };
}

describe("enumOptionsService.createEnumOption", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("creates an enum option with default color and enabled values when not provided", async () => {
    const mockFindFirst = vi.fn().mockResolvedValue(MOCK_FIELD);
    const mockCount = vi.fn().mockResolvedValue(2);
    const mockCreate = vi.fn().mockResolvedValue({
      ...MOCK_ENUM_OPTION,
      id: "opt-new",
      name: "Low",
      color: "none",
      enabled: true,
      sortOrder: 2,
    });

    routeCreateOptionDb({
      customField: { findFirst: mockFindFirst },
      customFieldEnumOption: { count: mockCount, create: mockCreate },
    });

    const result = await enumOptionsService.createEnumOption(
      TEST_FIELD_ID,
      TEST_ORG_ID,
      { name: "Low" }
    );

    expect(result.name).toBe("Low");
    expect(result.color).toBe("none");
    expect(result.enabled).toBe(true);
    expect(result.sortOrder).toBe(2);
    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          customFieldId: TEST_FIELD_ID,
          name: "Low",
          color: "none",
          enabled: true,
          sortOrder: 2,
        }),
      })
    );
  });

  it("assigns sortOrder equal to the current option count when sortOrder is not provided", async () => {
    const mockFindFirst = vi.fn().mockResolvedValue(MOCK_FIELD);
    const mockCount = vi.fn().mockResolvedValue(5);
    const mockCreate = vi.fn().mockResolvedValue({
      ...MOCK_ENUM_OPTION,
      id: "opt-6",
      name: "Critical",
      color: "none",
      enabled: true,
      sortOrder: 5,
    });

    routeCreateOptionDb({
      customField: { findFirst: mockFindFirst },
      customFieldEnumOption: { count: mockCount, create: mockCreate },
    });

    await enumOptionsService.createEnumOption(TEST_FIELD_ID, TEST_ORG_ID, {
      name: "Critical",
    });

    expect(mockCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sortOrder: 5 }),
      })
    );
  });

  it("throws when the field does not belong to the organization", async () => {
    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({
        customField: { findFirst: vi.fn().mockResolvedValue(null) },
      })
    );

    await expect(
      enumOptionsService.createEnumOption(TEST_FIELD_ID, "wrong-org", {
        name: "Medium",
      })
    ).rejects.toThrow(
      "Custom field not found or does not belong to organization"
    );
  });
});

describe("enumOptionsService.updateEnumOption", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("re-derives ENUM display values with one updateMany instead of a write per row", async () => {
    const { txValueDelegate, executeRaw } = mockUpdateEnumOptionDb(MOCK_FIELD);

    const result = await enumOptionsService.updateEnumOption(
      TEST_OPTION_ID,
      TEST_FIELD_ID,
      TEST_ORG_ID,
      { name: "Urgent" }
    );

    expect(result.name).toBe("Urgent");
    expect(txValueDelegate.updateMany).toHaveBeenCalledTimes(1);
    expect(txValueDelegate.updateMany).toHaveBeenCalledWith({
      where: {
        customFieldId: TEST_FIELD_ID,
        organizationId: TEST_ORG_ID,
        enumValueId: TEST_OPTION_ID,
      },
      data: { displayValue: "Urgent" },
    });
    expect(txValueDelegate.update).not.toHaveBeenCalled();
    expect(txValueDelegate.findMany).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("runs the rename under the raised transaction bounds, not Prisma's defaults", async () => {
    mockUpdateEnumOptionDb(MOCK_FIELD);

    await enumOptionsService.updateEnumOption(
      TEST_OPTION_ID,
      TEST_FIELD_ID,
      TEST_ORG_ID,
      { name: "Urgent" }
    );

    expect(mockWithDb.tx).toHaveBeenCalledWith(
      expect.any(Function),
      ENUM_OPTION_UPDATE_TX_OPTIONS
    );
    expect(ENUM_OPTION_UPDATE_TX_OPTIONS.timeout).toBeGreaterThan(5000);
    expect(ENUM_OPTION_UPDATE_TX_OPTIONS.maxWait).toBeGreaterThan(2000);
  });

  it("leaves value rows untouched when the name is not being changed", async () => {
    const { optionUpdate, txValueDelegate, executeRaw } =
      mockUpdateEnumOptionDb(MOCK_FIELD);

    await enumOptionsService.updateEnumOption(
      TEST_OPTION_ID,
      TEST_FIELD_ID,
      TEST_ORG_ID,
      { color: "blue" }
    );

    expect(optionUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ data: { color: "blue" } })
    );
    expect(txValueDelegate.updateMany).not.toHaveBeenCalled();
    expect(txValueDelegate.update).not.toHaveBeenCalled();
    expect(executeRaw).not.toHaveBeenCalled();
  });

  it("re-derives MULTI_ENUM display values in one statement inside the rename transaction", async () => {
    const { txValueDelegate, executeRaw } = mockUpdateEnumOptionDb(
      MOCK_MULTI_ENUM_FIELD
    );

    await enumOptionsService.updateEnumOption(
      TEST_OPTION_ID,
      TEST_FIELD_ID,
      TEST_ORG_ID,
      { name: "Urgent" }
    );

    expect(executeRaw).toHaveBeenCalledTimes(1);
    const [separator, updatedAt, fieldId, orgId, optionId] =
      executeRaw.mock.calls[0][0].values;
    expect([separator, fieldId, orgId, optionId]).toEqual([
      MULTI_ENUM_DISPLAY_SEPARATOR,
      TEST_FIELD_ID,
      TEST_ORG_ID,
      TEST_OPTION_ID,
    ]);
    expect(updatedAt).toBeInstanceOf(Date);
    expect(txValueDelegate.update).not.toHaveBeenCalled();
    expect(txValueDelegate.updateMany).not.toHaveBeenCalled();
    expect(txValueDelegate.findMany).not.toHaveBeenCalled();
  });
});

describe("enumOptionsService.reorderEnumOptions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reorders all options in a single batched UPDATE keyed by array position", async () => {
    const fieldWith3Options = {
      ...MOCK_FIELD,
      enumOptions: [
        { ...MOCK_ENUM_OPTION, id: "opt-a" },
        { ...MOCK_ENUM_OPTION, id: "opt-b" },
        { ...MOCK_ENUM_OPTION, id: "opt-c" },
      ],
    };
    const mockFindFirst = vi.fn().mockResolvedValue(fieldWith3Options);
    const mockExecuteRaw = vi.fn().mockResolvedValue(3);

    mockWithDb.tx.mockImplementation((callback: (tx: unknown) => unknown) =>
      callback({
        $executeRaw: mockExecuteRaw,
      })
    );

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({
        customField: { findFirst: mockFindFirst },
      })
    );

    const orderedIds = ["opt-c", "opt-a", "opt-b"];

    await enumOptionsService.reorderEnumOptions(
      TEST_FIELD_ID,
      TEST_ORG_ID,
      orderedIds
    );

    expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
    const sqlArg = mockExecuteRaw.mock.calls[0][0] as {
      values: unknown[];
    };
    const joinWrapper = sqlArg.values.find(
      (v): v is { __join: { values: unknown[] }[] } =>
        typeof v === "object" && v !== null && "__join" in v
    );
    const rows = joinWrapper?.__join.map((row) => row.values) ?? [];
    expect(rows).toEqual([
      ["opt-c", 0],
      ["opt-a", 1],
      ["opt-b", 2],
    ]);
    expect(sqlArg.values).toContain(TEST_FIELD_ID);
  });

  it("is a no-op (no SQL) when the field has no options to reorder", async () => {
    const fieldWithNoOptions = { ...MOCK_FIELD, enumOptions: [] };
    const mockFindFirst = vi.fn().mockResolvedValue(fieldWithNoOptions);
    const mockExecuteRaw = vi.fn().mockResolvedValue(0);
    mockWithDb.tx.mockReset();
    const mockTx = mockWithDb.tx;

    mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
      callback({ customField: { findFirst: mockFindFirst } })
    );

    await enumOptionsService.reorderEnumOptions(TEST_FIELD_ID, TEST_ORG_ID, []);

    expect(mockTx).not.toHaveBeenCalled();
    expect(mockExecuteRaw).not.toHaveBeenCalled();
  });
});

function routeCreateOptionDb(db: Record<string, unknown>) {
  mockWithDb.mockImplementation((callback: (db: unknown) => unknown) =>
    callback(db)
  );
  mockWithDb.tx.mockImplementation((callback: (tx: unknown) => unknown) =>
    callback(db)
  );
}
