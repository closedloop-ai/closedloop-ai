import {
  ColumnAlignment,
  ColumnFieldKind,
  ColumnRegistryIssueCode,
  validateColumnDefinitions,
} from "@repo/design-system/lib/column-registry";
import { describe, expect, it } from "vitest";
import {
  ARTIFACT_COLUMN_REGISTRY,
  artifactColumnDefinitions,
  artifactColumns,
} from "../fixtures";

describe("artifactColumnDefinitions", () => {
  it("is a clean set today", () => {
    expect(validateColumnDefinitions([...artifactColumnDefinitions])).toEqual(
      []
    );
  });

  it("names the offending column when a declaration breaks its kind's policy", () => {
    const issues = validateColumnDefinitions(
      artifactColumnDefinitions.map((definition) =>
        definition.id === "updated"
          ? { ...definition, groupable: true }
          : definition
      )
    );
    expect(issues).toHaveLength(1);
    expect(issues[0]?.columnId).toBe("updated");
    expect(issues[0]?.code).toBe(ColumnRegistryIssueCode.UnsupportedCapability);
  });

  it("reserves Custom for columns the reader invents, never a declared one", () => {
    for (const definition of artifactColumnDefinitions) {
      expect(definition.kind).not.toBe(ColumnFieldKind.Custom);
    }
  });

  it("declares a default width for every column, so the track needs no second map", () => {
    for (const definition of artifactColumnDefinitions) {
      expect(definition.width?.default).toBeGreaterThan(0);
    }
  });
});

describe("artifactColumns", () => {
  it("carries exactly the declared columns, in declaration order", () => {
    expect(artifactColumns.map((column) => column.id)).toEqual(
      artifactColumnDefinitions.map((definition) => definition.id)
    );
  });

  it("resolves alignment from the kind, so Number columns right-align their header", () => {
    const creationCost = artifactColumns.find(
      (column) => column.id === "creationCost"
    );
    expect(creationCost?.align).toBe(ColumnAlignment.End);
  });

  it("lets lineChanges take the Number default, so it shares creationCost's edge", () => {
    expect(
      artifactColumnDefinitions.find((column) => column.id === "lineChanges")
        ?.align
    ).toBeUndefined();
    for (const columnId of ["creationCost", "lineChanges"]) {
      expect(
        artifactColumns.find((column) => column.id === columnId)?.align
      ).toBe(ColumnAlignment.End);
    }
    expect(
      artifactColumns.find((column) => column.id === "comments")?.align
    ).toBe(ColumnAlignment.Start);
  });

  it("carries each column's declared capabilities onto the render prop", () => {
    const status = artifactColumns.find((column) => column.id === "status");
    expect(status?.sortable).toBe(true);
    expect(status?.filterable).toBe(true);
    expect(status?.groupable).toBe(true);
    const collaborators = artifactColumns.find(
      (column) => column.id === "collaborators"
    );
    expect(collaborators?.sortable).toBeFalsy();
    expect(collaborators?.groupable).toBeFalsy();
  });

  it("is keyed for lookup by the same ids the declarations carry", () => {
    for (const definition of artifactColumnDefinitions) {
      expect(ARTIFACT_COLUMN_REGISTRY.get(definition.id)?.label).toBe(
        definition.label
      );
    }
  });
});
