
export const InlineCellVariant = {
  Text: "text",
  Number: "number",
  Date: "date",
  Enum: "enum",
  Status: "status",
  Priority: "priority",
  Person: "person",
  MultiPerson: "multi-person",
  Tag: "tag",
  Reference: "reference",
} as const;
export type InlineCellVariant =
  (typeof InlineCellVariant)[keyof typeof InlineCellVariant];

export const InlineCellEntry = {
  Field: "field",
  Overlay: "overlay",
} as const;
export type InlineCellEntry =
  (typeof InlineCellEntry)[keyof typeof InlineCellEntry];

export const InlineCellCardinality = {
  Single: "single",
  Multiple: "multiple",
} as const;
export type InlineCellCardinality =
  (typeof InlineCellCardinality)[keyof typeof InlineCellCardinality];

export const InlineCellCommit = {
  Draft: "draft",
  Selection: "selection",
} as const;
export type InlineCellCommit =
  (typeof InlineCellCommit)[keyof typeof InlineCellCommit];

export const InlineCellAffordance = {
  WholeCell: "whole-cell",
  AdjacentControl: "adjacent-control",
} as const;
export type InlineCellAffordance =
  (typeof InlineCellAffordance)[keyof typeof InlineCellAffordance];

export type InlineCellVariantSpec = Readonly<{
  affordances: readonly [InlineCellAffordance, ...InlineCellAffordance[]];
  cardinalities: readonly [InlineCellCardinality, ...InlineCellCardinality[]];
  commit: InlineCellCommit;
  entry: InlineCellEntry;
}>;

export const INLINE_CELL_VARIANT_SPEC = {
  [InlineCellVariant.Text]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Draft,
    entry: InlineCellEntry.Field,
  },
  [InlineCellVariant.Number]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Draft,
    entry: InlineCellEntry.Field,
  },
  [InlineCellVariant.Date]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Enum]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single, InlineCellCardinality.Multiple],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Status]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Priority]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Person]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.MultiPerson]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Multiple],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Tag]: {
    affordances: [
      InlineCellAffordance.WholeCell,
      InlineCellAffordance.AdjacentControl,
    ],
    cardinalities: [InlineCellCardinality.Multiple],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
  [InlineCellVariant.Reference]: {
    affordances: [InlineCellAffordance.WholeCell],
    cardinalities: [InlineCellCardinality.Single, InlineCellCardinality.Multiple],
    commit: InlineCellCommit.Selection,
    entry: InlineCellEntry.Overlay,
  },
} as const satisfies Readonly<Record<InlineCellVariant, InlineCellVariantSpec>>;

export const InlineCellEditability = {
  Editable: "editable",
  ReadOnly: "read-only",
  Disabled: "disabled",
  Forbidden: "forbidden",
} as const;
export type InlineCellEditability =
  (typeof InlineCellEditability)[keyof typeof InlineCellEditability];

export type InlineCellEditabilitySpec = Readonly<{
  offersEditor: boolean;
  transient: boolean;
}>;

export const INLINE_CELL_EDITABILITY_SPEC: Readonly<
  Record<InlineCellEditability, InlineCellEditabilitySpec>
> = {
  [InlineCellEditability.Editable]: { offersEditor: true, transient: false },
  [InlineCellEditability.ReadOnly]: { offersEditor: false, transient: false },
  [InlineCellEditability.Disabled]: { offersEditor: false, transient: true },
  [InlineCellEditability.Forbidden]: { offersEditor: false, transient: false },
};

export const InlineCellValueState = {
  Present: "present",
  Empty: "empty",
  Unavailable: "unavailable",
  Loading: "loading",
} as const;
export type InlineCellValueState =
  (typeof InlineCellValueState)[keyof typeof InlineCellValueState];

export type InlineCellValue<TValue> =
  | Readonly<{
      state: typeof InlineCellValueState.Present;
      value: NonNullable<TValue>;
    }>
  | Readonly<{ state: typeof InlineCellValueState.Empty }>
  | Readonly<{ state: typeof InlineCellValueState.Unavailable }>
  | Readonly<{ state: typeof InlineCellValueState.Loading }>;

export const InlineCellCommitFailure = {
  Validation: "validation",
  Rejected: "rejected",
  Conflict: "conflict",
} as const;
export type InlineCellCommitFailure =
  (typeof InlineCellCommitFailure)[keyof typeof InlineCellCommitFailure];

export const InlineCellSelectionKind = {
  Known: "known",
  Unknown: "unknown",
  Absent: "absent",
  Malformed: "malformed",
} as const;
export type InlineCellSelectionKind =
  (typeof InlineCellSelectionKind)[keyof typeof InlineCellSelectionKind];

export type InlineCellSelection =
  | Readonly<{ kind: typeof InlineCellSelectionKind.Known; memberId: string }>
  | Readonly<{ kind: typeof InlineCellSelectionKind.Unknown; memberId: string }>
  | Readonly<{ kind: typeof InlineCellSelectionKind.Absent }>
  | Readonly<{ kind: typeof InlineCellSelectionKind.Malformed }>;

export type InlineCellContract<TValue> = InlineCellVariantShape &
  Readonly<{
    label: string;
    value: InlineCellValue<TValue>;
    editability: InlineCellEditability;
    onCommit: (next: TValue) => Promise<unknown> | void;
    onCancel?: () => void;
    onCommitFailure?: (failure: InlineCellCommitFailure) => void;
  }>;

type InlineCellVariantShape = {
  [V in InlineCellVariant]: Readonly<{
    variant: V;
    affordance: (typeof INLINE_CELL_VARIANT_SPEC)[V]["affordances"][number];
    cardinality: (typeof INLINE_CELL_VARIANT_SPEC)[V]["cardinalities"][number];
  }>;
}[InlineCellVariant];

export function opensInlineCellOverlay(variant: InlineCellVariant): boolean {
  return INLINE_CELL_VARIANT_SPEC[variant].entry === InlineCellEntry.Overlay;
}

export function holdsInlineCellDraft(variant: InlineCellVariant): boolean {
  return INLINE_CELL_VARIANT_SPEC[variant].commit === InlineCellCommit.Draft;
}

export function offersInlineCellEditor(
  editability: InlineCellEditability
): boolean {
  return INLINE_CELL_EDITABILITY_SPEC[editability].offersEditor;
}

export function resolveInlineCellSelection(
  raw: unknown,
  knownMemberIds: readonly string[]
): InlineCellSelection {
  if (raw === null || raw === undefined || raw === "") {
    return { kind: InlineCellSelectionKind.Absent };
  }
  if (typeof raw !== "string" || raw.trim() === "") {
    return { kind: InlineCellSelectionKind.Malformed };
  }
  if (knownMemberIds.includes(raw)) {
    return { kind: InlineCellSelectionKind.Known, memberId: raw };
  }
  return { kind: InlineCellSelectionKind.Unknown, memberId: raw };
}

export function resolveInlineCellSelections(
  raw: unknown,
  knownMemberIds: readonly string[]
): readonly InlineCellSelection[] {
  if (raw === null || raw === undefined) {
    return [];
  }
  if (!Array.isArray(raw)) {
    return [{ kind: InlineCellSelectionKind.Malformed }];
  }
  const seenMemberIds = new Set<string>();
  return raw
    .map((entry) => resolveInlineCellSelection(entry, knownMemberIds))
    .filter((selection) => {
      if (!("memberId" in selection)) {
        return true;
      }
      if (seenMemberIds.has(selection.memberId)) {
        return false;
      }
      seenMemberIds.add(selection.memberId);
      return true;
    });
}

export function classifyInlineCellCommitFailure(
  reason: unknown
): InlineCellCommitFailure {
  for (const member of Object.values(InlineCellCommitFailure)) {
    if (reason === member) {
      return member;
    }
  }
  return InlineCellCommitFailure.Rejected;
}
