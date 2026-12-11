import { beforeEach, describe, expect, it, vi } from "vitest";

const mockFindFirst = vi.fn();
const mockFindMany = vi.fn();

vi.mock("@repo/database", () => ({
  withDb: (fn: (db: unknown) => unknown) =>
    fn({ customField: { findFirst: mockFindFirst, findMany: mockFindMany } }),
}));

import {
  CustomFieldEntityType,
  CustomFieldType,
} from "@repo/api/src/types/custom-field";
import { CustomFieldQueryRejection } from "@repo/api/src/types/custom-field-list-query";
import { customFieldListService } from "./custom-field-list-service";

describe("customFieldListService.describeField", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns ok for a valid field that includes the entity type", async () => {
    mockFindFirst.mockResolvedValue({
      id: "f1",
      fieldType: CustomFieldType.Text,
      isSortable: true,
      isSearchable: true,
      entityTypes: [CustomFieldEntityType.Document],
    });

    const result = await customFieldListService.describeField(
      "f1",
      "org-1",
      CustomFieldEntityType.Document
    );

    expect(mockFindFirst).toHaveBeenCalledWith({
      where: { id: "f1", organizationId: "org-1" },
      select: {
        id: true,
        fieldType: true,
        isSortable: true,
        isSearchable: true,
        entityTypes: true,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.id).toBe("f1");
    }
  });

  it("describes multiple fields with one org-scoped read", async () => {
    mockFindMany.mockResolvedValue(
      ["f1", "f2"].map((id) => ({
        id,
        fieldType: CustomFieldType.Text,
        isSortable: true,
        isSearchable: true,
        entityTypes: [CustomFieldEntityType.Document],
      }))
    );
    const result = await customFieldListService.describeFields(
      ["f1", "f2"],
      "org-1"
    );
    expect(mockFindMany).toHaveBeenCalledExactlyOnceWith({
      where: { id: { in: ["f1", "f2"] }, organizationId: "org-1" },
      select: {
        id: true,
        fieldType: true,
        isSortable: true,
        isSearchable: true,
        entityTypes: true,
      },
    });
    expect(result.ok && [...result.value.keys()]).toEqual(["f1", "f2"]);
  });

  it("returns UnknownField when field is not found", async () => {
    mockFindFirst.mockResolvedValue(null);

    const result = await customFieldListService.describeField("f1", "org-1");

    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.UnknownField,
    });
  });

  it("refuses a field whose stored type this build's client cannot read, rather than throwing", async () => {
    mockFindFirst.mockRejectedValue(
      Object.assign(
        new Error("Value 'DURATION' not found in enum 'CustomFieldType'"),
        { code: "P2023" }
      )
    );

    const result = await customFieldListService.describeField("f1", "org-1");

    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.UnsupportedFieldType,
    });
  });

  it("rethrows a P2023 that is not an unknown enum value", async () => {
    const malformedUuid = Object.assign(
      new Error("Inconsistent column data: Malformed UUID"),
      { code: "P2023" }
    );
    mockFindFirst.mockRejectedValue(malformedUuid);

    await expect(
      customFieldListService.describeField("f1", "org-1")
    ).rejects.toBe(malformedUuid);
  });

  it("returns UnknownField when field does not include the entity type", async () => {
    mockFindFirst.mockResolvedValue({
      id: "f1",
      fieldType: "TEXT",
      isSortable: true,
      isSearchable: true,
      entityTypes: [CustomFieldEntityType.Project],
    });

    const result = await customFieldListService.describeField(
      "f1",
      "org-1",
      CustomFieldEntityType.Document
    );

    expect(result).toEqual({
      ok: false,
      error: CustomFieldQueryRejection.UnknownField,
    });
  });
});
