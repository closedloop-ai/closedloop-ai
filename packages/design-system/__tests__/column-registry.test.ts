import {
  COLUMN_KIND_POLICY,
  ColumnAlignment,
  type ColumnDefinition,
  ColumnFieldKind,
  ColumnPriority,
  ColumnRegistryIssueCode,
  createColumnRegistry,
  resolveColumnAlignment,
  resolveColumnCapabilities,
  resolveColumnDefaultWidth,
  validateColumnDefinitions,
} from "@closedloop-ai/design-system/lib/column-registry";
import { describe, expect, it } from "vitest";

const EXPECTED_KINDS = [
  "text",
  "number",
  "date",
  "choice",
  "choice-list",
  "person",
  "person-list",
  "reference",
  "custom",
];

const EXPECTED_POLICY: Record<
  string,
  { groupable: boolean; defaultAlign: string }
> = {
  text: { groupable: false, defaultAlign: "start" },
  number: { groupable: false, defaultAlign: "end" },
  date: { groupable: false, defaultAlign: "start" },
  choice: { groupable: true, defaultAlign: "start" },
  "choice-list": { groupable: true, defaultAlign: "start" },
  person: { groupable: true, defaultAlign: "start" },
  "person-list": { groupable: true, defaultAlign: "start" },
  reference: { groupable: true, defaultAlign: "start" },
  custom: { groupable: true, defaultAlign: "start" },
};

const RESIZE_FLOOR_PX = 60;

const DUPLICATE_ID_MESSAGE = /name.*declared more than once/;

function textColumn(
  overrides: Partial<ColumnDefinition> = {}
): ColumnDefinition {
  return {
    id: "name",
    label: "Name",
    kind: ColumnFieldKind.Text,
    ...overrides,
  };
}

function codesFrom(definitions: ColumnDefinition[]): string[] {
  return validateColumnDefinitions(definitions).map((issue) => issue.code);
}

describe("column kind and policy vocabulary", () => {
  it("declares exactly the nine field kinds the contract names", () => {
    expect([...Object.values(ColumnFieldKind)].sort()).toEqual(
      [...EXPECTED_KINDS].sort()
    );
  });

  it("carries a policy row for every kind, matching the contract", () => {
    const policyByKind: Record<
      string,
      { groupable: boolean; defaultAlign: string }
    > = COLUMN_KIND_POLICY;
    expect([...Object.keys(policyByKind)].sort()).toEqual(
      [...EXPECTED_KINDS].sort()
    );
    for (const kind of EXPECTED_KINDS) {
      expect({ kind, ...policyByKind[kind] }).toEqual({
        kind,
        ...EXPECTED_POLICY[kind],
      });
    }
  });

  it("declares the alignment and priority vocabularies", () => {
    expect([...Object.values(ColumnAlignment)].sort()).toEqual([
      "center",
      "end",
      "start",
    ]);
    expect([...Object.values(ColumnPriority)].sort()).toEqual([
      "essential",
      "high",
      "low",
      "medium",
    ]);
  });
});

describe("validateColumnDefinitions", () => {
  it("accepts a well-formed set", () => {
    expect(
      validateColumnDefinitions([
        textColumn(),
        {
          id: "status",
          label: "Status",
          kind: ColumnFieldKind.Choice,
          groupable: true,
          filterable: true,
        },
        {
          id: "loc",
          label: "Lines",
          kind: ColumnFieldKind.Number,
          width: { min: 80, default: 120, max: 240 },
        },
      ])
    ).toEqual([]);
  });

  it("reports a duplicate id once per repeat after the first", () => {
    const duplicatesIn = (definitions: ColumnDefinition[]) =>
      validateColumnDefinitions(definitions).filter(
        (issue) => issue.code === ColumnRegistryIssueCode.DuplicateId
      );
    const twice = duplicatesIn([textColumn(), textColumn({ label: "Again" })]);
    expect(twice).toHaveLength(1);
    expect(twice[0].columnId).toBe("name");
    expect(
      duplicatesIn([textColumn(), textColumn(), textColumn()])
    ).toHaveLength(2);
  });

  it("rejects an id with surrounding whitespace, which evades duplicate detection", () => {
    expect(codesFrom([textColumn({ id: " name" })])).toContain("blank-id");
    expect(codesFrom([textColumn({ id: "name " })])).toContain("blank-id");
    expect(codesFrom([textColumn({ id: "name" })])).toEqual([]);
    const issues = validateColumnDefinitions([
      textColumn(),
      textColumn({ id: " name" }),
    ]);
    expect(
      issues.some((issue) => issue.code === ColumnRegistryIssueCode.DuplicateId)
    ).toBe(false);
  });

  it("rejects a blank id and reports it by index", () => {
    const issues = validateColumnDefinitions([
      textColumn(),
      textColumn({ id: "   " }),
    ]);
    const blank = issues.find(
      (issue) => issue.code === ColumnRegistryIssueCode.BlankId
    );
    expect(blank?.columnId).toBe("#1");
  });

  it("rejects a blank label with no ariaLabel, and accepts one with", () => {
    expect(codesFrom([textColumn({ label: "" })])).toContain(
      "missing-accessible-name"
    );
    expect(
      codesFrom([textColumn({ label: "", ariaLabel: "Row actions" })])
    ).toEqual([]);
    expect(codesFrom([textColumn({ label: "", ariaLabel: "  " })])).toContain(
      "missing-accessible-name"
    );
  });

  it("refuses groupable on a continuous or free-form kind", () => {
    expect(
      codesFrom([textColumn({ kind: ColumnFieldKind.Text, groupable: true })])
    ).toContain("unsupported-capability");
    expect(
      codesFrom([textColumn({ kind: ColumnFieldKind.Number, groupable: true })])
    ).toContain("unsupported-capability");
    expect(
      codesFrom([textColumn({ kind: ColumnFieldKind.Date, groupable: true })])
    ).toContain("unsupported-capability");
  });

  it("permits groupable on a banded kind", () => {
    expect(
      codesFrom([textColumn({ kind: ColumnFieldKind.Choice, groupable: true })])
    ).toEqual([]);
    expect(
      codesFrom([textColumn({ kind: ColumnFieldKind.Person, groupable: true })])
    ).toEqual([]);
  });

  it("refuses any declared bound below the shared resize floor", () => {
    for (const width of [
      { min: RESIZE_FLOOR_PX - 1 },
      { default: RESIZE_FLOOR_PX - 1 },
      { max: RESIZE_FLOOR_PX - 1 },
    ]) {
      expect(codesFrom([textColumn({ width })])).toContain(
        "invalid-width-bounds"
      );
    }
    expect(
      codesFrom([
        textColumn({
          width: {
            min: RESIZE_FLOOR_PX,
            default: RESIZE_FLOOR_PX,
            max: RESIZE_FLOOR_PX,
          },
        }),
      ])
    ).toEqual([]);
  });

  it("refuses inverted bounds and a default outside them", () => {
    expect(
      codesFrom([textColumn({ width: { min: 200, max: 100 } })])
    ).toContain("invalid-width-bounds");
    expect(
      codesFrom([textColumn({ width: { min: 100, default: 90, max: 300 } })])
    ).toContain("invalid-width-bounds");
    expect(
      codesFrom([textColumn({ width: { min: 100, default: 400, max: 300 } })])
    ).toContain("invalid-width-bounds");
  });

  it("refuses a non-finite or non-positive width without also inventing a bounds error", () => {
    const issues = validateColumnDefinitions([
      textColumn({ width: { min: Number.NaN } }),
    ]);
    expect(issues.map((issue) => issue.code)).toEqual(["invalid-width-bounds"]);
    expect(codesFrom([textColumn({ width: { default: 0 } })])).toEqual([
      "invalid-width-bounds",
    ]);
    expect(
      codesFrom([textColumn({ width: { max: Number.POSITIVE_INFINITY } })])
    ).toEqual(["invalid-width-bounds"]);
  });

  it("refuses a magnitude past the safe integer range", () => {
    const unsafe = Number.MAX_SAFE_INTEGER + 1;
    expect(Number.isFinite(unsafe) && Number.isInteger(unsafe)).toBe(true);
    for (const width of [
      { min: unsafe },
      { min: 80, default: unsafe },
      { min: 80, max: unsafe },
    ]) {
      expect(codesFrom([textColumn({ width })])).toEqual([
        "invalid-width-bounds",
      ]);
    }
    expect(
      codesFrom([textColumn({ width: { max: Number.MAX_SAFE_INTEGER } })])
    ).toEqual([]);
  });

  it("refuses a fractional bound, which the resize path would round away", () => {
    expect(codesFrom([textColumn({ width: { min: 80.5 } })])).toContain(
      "invalid-width-bounds"
    );
    expect(
      codesFrom([textColumn({ width: { min: 80, default: 120.7 } })])
    ).toContain("invalid-width-bounds");
    expect(
      codesFrom([textColumn({ width: { min: 80, default: 120, max: 240.25 } })])
    ).toContain("invalid-width-bounds");
    expect(
      codesFrom([textColumn({ width: { min: 80, default: 120, max: 240 } })])
    ).toEqual([]);
  });

  it("refuses a column that starts hidden and can never be shown", () => {
    expect(
      codesFrom([textColumn({ defaultHidden: true, hideable: false })])
    ).toContain("unreachable-column");
    expect(codesFrom([textColumn({ defaultHidden: true })])).toEqual([]);
    expect(codesFrom([textColumn({ hideable: false })])).toEqual([]);
  });

  it("reports every problem in one pass rather than stopping at the first", () => {
    const issues = validateColumnDefinitions([
      textColumn({
        id: "",
        label: "",
        kind: ColumnFieldKind.Number,
        groupable: true,
        width: { min: 10 },
      }),
    ]);
    expect([...issues.map((issue) => issue.code)].sort()).toEqual(
      [
        "blank-id",
        "invalid-width-bounds",
        "missing-accessible-name",
        "unsupported-capability",
      ].sort()
    );
    expect([...new Set(issues.map((issue) => issue.columnId))]).toEqual(["#0"]);
  });

  it("names a blank-id column by index even when it is also a duplicate", () => {
    const issues = validateColumnDefinitions([
      textColumn({ id: "" }),
      textColumn({ id: "" }),
    ]);
    expect([...new Set(issues.map((issue) => issue.columnId))].sort()).toEqual([
      "#0",
      "#1",
    ]);
  });
});

describe("createColumnRegistry", () => {
  it("throws on an invalid set, naming the column and the reason", () => {
    expect(() =>
      createColumnRegistry([textColumn(), textColumn()])
    ).toThrowError(DUPLICATE_ID_MESSAGE);
  });

  it("looks a definition up by id and returns undefined for an unknown one", () => {
    const registry = createColumnRegistry([
      textColumn(),
      { id: "status", label: "Status", kind: ColumnFieldKind.Choice },
    ]);
    expect(registry.get("status")?.label).toBe("Status");
    expect(registry.get("retired-column")).toBeUndefined();
  });

  it("keeps declaration order and does not alias the caller's array", () => {
    const declarations = [
      textColumn(),
      { id: "status", label: "Status", kind: ColumnFieldKind.Choice },
    ];
    const registry = createColumnRegistry(declarations);
    declarations.push({
      id: "late",
      label: "Late",
      kind: ColumnFieldKind.Text,
    });
    expect(registry.definitions.map((column) => column.id)).toEqual([
      "name",
      "status",
    ]);
  });

  it("freezes the declarations it hands out, so nothing can desync byId from the render prop", () => {
    const source = textColumn({ width: { min: 80, default: 120 } });
    const registry = createColumnRegistry([source]);

    source.id = "renamed";
    source.label = "Renamed";
    expect(registry.get("name")?.label).toBe("Name");
    expect(registry.get("renamed")).toBeUndefined();
    expect(registry.toGridColumns()[0].id).toBe("name");

    const held = registry.get("name");
    expect(() => {
      (held as ColumnDefinition).id = "renamed";
    }).toThrow(TypeError);
    expect(() => {
      (held?.width as { min: number }).min = 10;
    }).toThrow(TypeError);
    expect(registry.get("name")?.id).toBe("name");
    expect(resolveColumnDefaultWidth(registry.definitions[0])).toBe(120);
  });

  it("adapts to the grid render prop, dropping declaration-only fields", () => {
    const registry = createColumnRegistry([
      {
        id: "loc",
        label: "Lines",
        kind: ColumnFieldKind.Number,
        className: "tabular-nums",
        sortable: true,
        tooltip: "Lines changed",
        width: { min: 80, default: 120 },
        priority: ColumnPriority.Low,
        pinnable: true,
        movable: false,
      },
    ]);
    expect(registry.toGridColumns()).toEqual([
      {
        id: "loc",
        label: "Lines",
        className: "tabular-nums",
        sortable: true,
        filterable: undefined,
        groupable: undefined,
        tooltip: "Lines changed",
        ariaLabel: undefined,
        align: ColumnAlignment.End,
      },
    ]);
  });

  it("carries the accessible name of a blank-label column through the adapter", () => {
    const registry = createColumnRegistry([
      {
        id: "actions",
        label: "",
        kind: ColumnFieldKind.Custom,
        ariaLabel: "Row actions",
      },
    ]);
    expect(validateColumnDefinitions(registry.definitions)).toEqual([]);
    expect(registry.toGridColumns()[0].ariaLabel).toBe("Row actions");
  });
});

describe("resolveColumnAlignment", () => {
  it("uses the column's own declaration when it has one", () => {
    expect(
      resolveColumnAlignment(
        textColumn({
          kind: ColumnFieldKind.Number,
          align: ColumnAlignment.Center,
        })
      )
    ).toBe("center");
  });

  it("falls back to the kind's alignment, which right-aligns numbers", () => {
    expect(resolveColumnAlignment(textColumn())).toBe("start");
    expect(
      resolveColumnAlignment(textColumn({ kind: ColumnFieldKind.Number }))
    ).toBe("end");
  });
});

describe("resolveColumnDefaultWidth", () => {
  it("prefers the declared default, then the declared min", () => {
    expect(
      resolveColumnDefaultWidth(
        textColumn({ width: { min: 80, default: 200 } })
      )
    ).toBe(200);
    expect(resolveColumnDefaultWidth(textColumn({ width: { min: 80 } }))).toBe(
      80
    );
  });

  it("falls back to the shared floor, and never returns below it", () => {
    expect(resolveColumnDefaultWidth(textColumn())).toBe(RESIZE_FLOOR_PX);
    expect(
      resolveColumnDefaultWidth(textColumn({ width: { default: 10 } }))
    ).toBe(RESIZE_FLOOR_PX);
  });

  it("rounds a fractional declared width to a whole pixel", () => {
    expect(
      resolveColumnDefaultWidth(textColumn({ width: { default: 120.4 } }))
    ).toBe(120);
  });

  it("clamps to the column's own bounds, not only the shared floor", () => {
    expect(
      resolveColumnDefaultWidth(
        textColumn({ width: { min: 100, default: 400, max: 300 } })
      )
    ).toBe(300);
    expect(
      resolveColumnDefaultWidth(
        textColumn({ width: { min: 200, default: 100 } })
      )
    ).toBe(200);
    expect(
      resolveColumnDefaultWidth(
        textColumn({ width: { min: 200, default: 150, max: 100 } })
      )
    ).toBe(200);
    expect(
      resolveColumnDefaultWidth(
        textColumn({ width: { min: 80, default: 120, max: 240 } })
      )
    ).toBe(120);
  });
});

describe("resolveColumnCapabilities", () => {
  it("applies the documented defaults, which three fields invert when read raw", () => {
    const definition = textColumn();
    expect(definition.hideable).toBeUndefined();
    expect(resolveColumnCapabilities(definition)).toEqual({
      hideable: true,
      movable: true,
      resizable: true,
      pinnable: false,
    });
  });

  it("prefers an explicit declaration at either polarity", () => {
    expect(
      resolveColumnCapabilities(
        textColumn({
          hideable: false,
          movable: false,
          resizable: false,
          pinnable: true,
        })
      )
    ).toEqual({
      hideable: false,
      movable: false,
      resizable: false,
      pinnable: true,
    });
  });

  it("is the same answer the unreachable-column rule acts on", () => {
    const stuck = textColumn({ defaultHidden: true, hideable: false });
    expect(resolveColumnCapabilities(stuck).hideable).toBe(false);
    expect(codesFrom([stuck])).toContain("unreachable-column");

    const fine = textColumn({ defaultHidden: true });
    expect(resolveColumnCapabilities(fine).hideable).toBe(true);
    expect(codesFrom([fine])).toEqual([]);
  });
});
