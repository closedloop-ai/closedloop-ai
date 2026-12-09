
import {
  clampColumnWidth,
  MIN_COLUMN_WIDTH_PX,
} from "@closedloop-ai/design-system/lib/column-order";
import type { GridTableV2Column } from "@closedloop-ai/design-system/lib/grid-table-v2-types";

export const ColumnFieldKind = {
  Text: "text",
  Number: "number",
  Date: "date",
  Choice: "choice",
  ChoiceList: "choice-list",
  Person: "person",
  PersonList: "person-list",
  Reference: "reference",
  Custom: "custom",
} as const;
export type ColumnFieldKind =
  (typeof ColumnFieldKind)[keyof typeof ColumnFieldKind];

export const ColumnAlignment = {
  Start: "start",
  Center: "center",
  End: "end",
} as const;
export type ColumnAlignment =
  (typeof ColumnAlignment)[keyof typeof ColumnAlignment];

export const ColumnPriority = {
  Essential: "essential",
  High: "high",
  Medium: "medium",
  Low: "low",
} as const;
export type ColumnPriority =
  (typeof ColumnPriority)[keyof typeof ColumnPriority];

export type ColumnWidthBounds = {
  min?: number;
  default?: number;
  max?: number;
};

export type ColumnDefinition = {
  id: string;
  label: string;
  kind: ColumnFieldKind;
  ariaLabel?: string;
  tooltip?: string;
  align?: ColumnAlignment;
  width?: ColumnWidthBounds;
  priority?: ColumnPriority;
  sortable?: boolean;
  filterable?: boolean;
  groupable?: boolean;
  hideable?: boolean;
  movable?: boolean;
  resizable?: boolean;
  pinnable?: boolean;
  defaultHidden?: boolean;
  className?: string;
};

export type ColumnKindPolicy = {
  groupable: boolean;
  defaultAlign: ColumnAlignment;
};

export const COLUMN_KIND_POLICY: Record<ColumnFieldKind, ColumnKindPolicy> = {
  [ColumnFieldKind.Text]: {
    groupable: false,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.Number]: {
    groupable: false,
    defaultAlign: ColumnAlignment.End,
  },
  [ColumnFieldKind.Date]: {
    groupable: false,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.Choice]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.ChoiceList]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.Person]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.PersonList]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.Reference]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
  [ColumnFieldKind.Custom]: {
    groupable: true,
    defaultAlign: ColumnAlignment.Start,
  },
};

export const ColumnRegistryIssueCode = {
  DuplicateId: "duplicate-id",
  BlankId: "blank-id",
  MissingAccessibleName: "missing-accessible-name",
  InvalidWidthBounds: "invalid-width-bounds",
  UnsupportedCapability: "unsupported-capability",
  UnreachableColumn: "unreachable-column",
} as const;
export type ColumnRegistryIssueCode =
  (typeof ColumnRegistryIssueCode)[keyof typeof ColumnRegistryIssueCode];

export type ColumnRegistryIssue = {
  code: ColumnRegistryIssueCode;
  columnId: string;
  message: string;
};

export type ColumnRegistry = {
  definitions: readonly Readonly<ColumnDefinition>[];
  get(id: string): Readonly<ColumnDefinition> | undefined;
  toGridColumns(): GridTableV2Column[];
};

export function validateColumnDefinitions(
  definitions: readonly ColumnDefinition[]
): ColumnRegistryIssue[] {
  const issues: ColumnRegistryIssue[] = [];
  const seen = new Set<string>();
  definitions.forEach((definition, index) => {
    const columnId = displayColumnId(definition, index);
    if (seen.has(definition.id)) {
      issues.push({
        code: ColumnRegistryIssueCode.DuplicateId,
        columnId,
        message: `column id "${definition.id}" is declared more than once`,
      });
    }
    seen.add(definition.id);
    collectDefinitionIssues(definition, columnId, issues);
  });
  return issues;
}

export function resolveColumnAlignment(
  definition: ColumnDefinition
): ColumnAlignment {
  return definition.align ?? COLUMN_KIND_POLICY[definition.kind].defaultAlign;
}

export function resolveColumnDefaultWidth(definition: ColumnDefinition): number {
  const declared = definition.width?.default ?? definition.width?.min;
  if (declared === undefined) {
    return MIN_COLUMN_WIDTH_PX;
  }
  return clampColumnWidthToBounds(definition, declared);
}

export function clampColumnWidthToBounds(
  definition: ColumnDefinition,
  width: number
): number {
  const bounds = definition.width;
  let resolved = clampColumnWidth(width);
  if (bounds?.max !== undefined) {
    resolved = Math.min(resolved, clampColumnWidth(bounds.max));
  }
  if (bounds?.min !== undefined) {
    resolved = Math.max(resolved, clampColumnWidth(bounds.min));
  }
  return resolved;
}

export type ResolvedColumnCapabilities = {
  hideable: boolean;
  movable: boolean;
  resizable: boolean;
  pinnable: boolean;
};

const COLUMN_CAPABILITY_DEFAULTS: Readonly<ResolvedColumnCapabilities> = {
  hideable: true,
  movable: true,
  resizable: true,
  pinnable: false,
};

export function resolveColumnCapabilities(
  definition: ColumnDefinition
): ResolvedColumnCapabilities {
  return {
    hideable: definition.hideable ?? COLUMN_CAPABILITY_DEFAULTS.hideable,
    movable: definition.movable ?? COLUMN_CAPABILITY_DEFAULTS.movable,
    resizable: definition.resizable ?? COLUMN_CAPABILITY_DEFAULTS.resizable,
    pinnable: definition.pinnable ?? COLUMN_CAPABILITY_DEFAULTS.pinnable,
  };
}

export function createColumnRegistry(
  definitions: readonly ColumnDefinition[]
): ColumnRegistry {
  const issues = validateColumnDefinitions(definitions);
  if (issues.length > 0) {
    const detail = issues
      .map((issue) => `${issue.columnId}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid column registry — ${detail}`);
  }
  const declared = definitions.map(freezeDefinition);
  const byId = new Map(
    declared.map((definition) => [definition.id, definition])
  );
  return {
    definitions: declared,
    get: (id: string) => byId.get(id),
    toGridColumns: () => declared.map(toGridColumn),
  };
}

export function toGridColumn(
  definition: ColumnDefinition
): GridTableV2Column {
  return {
    id: definition.id,
    label: definition.label,
    className: definition.className,
    sortable: definition.sortable,
    filterable: definition.filterable,
    groupable: definition.groupable,
    tooltip: definition.tooltip,
    ariaLabel: definition.ariaLabel,
    align: resolveColumnAlignment(definition),
  };
}

function freezeDefinition(
  definition: ColumnDefinition
): Readonly<ColumnDefinition> {
  const copy = { ...definition };
  if (copy.width) {
    copy.width = Object.freeze({ ...copy.width });
  }
  return Object.freeze(copy);
}

function displayColumnId(
  definition: ColumnDefinition,
  index: number
): string {
  return definition.id.trim() === "" ? `#${index}` : definition.id;
}

function isPositiveWidth(value: number | undefined): boolean {
  return value === undefined || (Number.isFinite(value) && value > 0);
}

function collectWidthIssues(
  definition: ColumnDefinition,
  columnId: string,
  issues: ColumnRegistryIssue[]
): void {
  const { width } = definition;
  if (!width) {
    return;
  }
  const push = (message: string) => {
    issues.push({
      code: ColumnRegistryIssueCode.InvalidWidthBounds,
      columnId,
      message,
    });
  };
  if (
    !(
      isPositiveWidth(width.min) &&
      isPositiveWidth(width.default) &&
      isPositiveWidth(width.max)
    )
  ) {
    push("width bounds must be finite and positive");
    return;
  }
  for (const [name, value] of [
    ["min", width.min],
    ["default", width.default],
    ["max", width.max],
  ] as const) {
    if (value === undefined) {
      continue;
    }
    if (value < MIN_COLUMN_WIDTH_PX) {
      push(`width.${name} ${value} is below the ${MIN_COLUMN_WIDTH_PX}px floor`);
    }
    if (!Number.isSafeInteger(value)) {
      push(
        Number.isInteger(value)
          ? `width.${name} ${value} exceeds the safe integer range`
          : `width.${name} ${value} must be a whole number of pixels`
      );
    }
  }
  if (
    width.min !== undefined &&
    width.max !== undefined &&
    width.max < width.min
  ) {
    push(`width.max ${width.max} is below width.min ${width.min}`);
  }
  if (width.default !== undefined) {
    const belowMin = width.min !== undefined && width.default < width.min;
    const aboveMax = width.max !== undefined && width.default > width.max;
    if (belowMin || aboveMax) {
      push(`width.default ${width.default} sits outside its own bounds`);
    }
  }
}

function collectDefinitionIssues(
  definition: ColumnDefinition,
  columnId: string,
  issues: ColumnRegistryIssue[]
): void {
  if (definition.id.trim() === "") {
    issues.push({
      code: ColumnRegistryIssueCode.BlankId,
      columnId,
      message: "a column id must be a non-empty string",
    });
  } else if (definition.id !== definition.id.trim()) {
    issues.push({
      code: ColumnRegistryIssueCode.BlankId,
      columnId,
      message: `column id "${definition.id}" must not have surrounding whitespace`,
    });
  }
  const hasAriaLabel = (definition.ariaLabel ?? "").trim() !== "";
  if (definition.label.trim() === "" && !hasAriaLabel) {
    issues.push({
      code: ColumnRegistryIssueCode.MissingAccessibleName,
      columnId,
      message:
        "a column with a blank label must declare ariaLabel, or its header announces no name",
    });
  }
  if (definition.groupable && !COLUMN_KIND_POLICY[definition.kind].groupable) {
    issues.push({
      code: ColumnRegistryIssueCode.UnsupportedCapability,
      columnId,
      message: `kind "${definition.kind}" cannot declare groupable — grouping it yields one band per row`,
    });
  }
  if (definition.defaultHidden && !resolveColumnCapabilities(definition).hideable) {
    issues.push({
      code: ColumnRegistryIssueCode.UnreachableColumn,
      columnId,
      message:
        "defaultHidden with hideable:false leaves the column permanently unreachable",
    });
  }
  collectWidthIssues(definition, columnId, issues);
}
