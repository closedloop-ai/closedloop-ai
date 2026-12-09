
export const FIRST_COLUMN_INDEX = 1;

export function getDataColumnIndex(
  leadColumnIndex: number,
  dataColumnIndex: number
): number {
  return leadColumnIndex + 1 + dataColumnIndex;
}

export function getColumnCount(
  leadColumnIndex: number,
  dataColumnCount: number
): number {
  return leadColumnIndex + dataColumnCount;
}

export function ariaTableProps(
  enabled: boolean,
  columnCount: number
): { role?: "table"; "aria-colcount"?: number } {
  return enabled ? { role: "table", "aria-colcount": columnCount } : {};
}

export function ariaRowGroupProps(enabled: boolean): { role?: "rowgroup" } {
  return enabled ? { role: "rowgroup" } : {};
}

export function ariaRowProps(enabled: boolean): { role?: "row" } {
  return enabled ? { role: "row" } : {};
}

export function ariaCellProps(
  enabled: boolean,
  colIndex: number,
  colSpan?: number
): { role?: "cell"; "aria-colindex"?: number; "aria-colspan"?: number } {
  if (!enabled) {
    return {};
  }
  return {
    role: "cell",
    "aria-colindex": colIndex,
    ...(colSpan === undefined ? {} : { "aria-colspan": colSpan }),
  };
}

export function ariaColumnHeaderProps(
  enabled: boolean,
  colIndex: number,
  ariaLabel?: string
): { role?: "columnheader"; "aria-colindex"?: number; "aria-label"?: string } {
  if (!enabled) {
    return {};
  }
  return {
    role: "columnheader",
    "aria-colindex": colIndex,
    ...(ariaLabel === undefined ? {} : { "aria-label": ariaLabel }),
  };
}

export function ariaPresentationProps(enabled: boolean): {
  role?: "presentation";
} {
  return enabled ? { role: "presentation" } : {};
}

export function resolveColumnHeaderAriaLabel(
  label: string,
  columnId: string,
  ariaLabel?: string
): string | undefined {
  if (label.trim() !== "") {
    return undefined;
  }
  return resolveColumnControlName(label, columnId, ariaLabel);
}

export function resolveColumnControlName(
  label: string,
  columnId: string,
  ariaLabel?: string
): string {
  if (label.trim() !== "") {
    return label;
  }
  return ariaLabel?.trim() ? ariaLabel : columnId;
}

type GridColumnTracksBase = {
  readonly leadColumnIndex: number;
  readonly columnCount: number;
  readonly dataColumnIndex: (index: number) => number;
  readonly trailingColumnIndex: number | undefined;
};

export type GridColumnTracks =
  | (GridColumnTracksBase & {
      readonly hasLeadingUtility: true;
      readonly leadingUtilityColumnIndex: number;
    })
  | (GridColumnTracksBase & {
      readonly hasLeadingUtility: false;
      readonly leadingUtilityColumnIndex: undefined;
    });

export function resolveGridColumnTracks({
  hasLeadingUtility,
  dataColumnCount,
  hasTrailingTrack = false,
}: {
  hasLeadingUtility: boolean;
  dataColumnCount: number;
  hasTrailingTrack?: boolean;
}): GridColumnTracks {
  const leadColumnIndex = hasLeadingUtility
    ? FIRST_COLUMN_INDEX + 1
    : FIRST_COLUMN_INDEX;
  const dataColumnIndex = (index: number) =>
    getDataColumnIndex(leadColumnIndex, index);
  const base: GridColumnTracksBase = {
    leadColumnIndex,
    columnCount: getColumnCount(
      leadColumnIndex,
      dataColumnCount + (hasTrailingTrack ? 1 : 0)
    ),
    dataColumnIndex,
    trailingColumnIndex:
      hasTrailingTrack ? dataColumnIndex(dataColumnCount) : undefined,
  };
  return hasLeadingUtility
    ? {
        ...base,
        hasLeadingUtility: true,
        leadingUtilityColumnIndex: FIRST_COLUMN_INDEX,
      }
    : { ...base, hasLeadingUtility: false, leadingUtilityColumnIndex: undefined };
}

export function formatGridCardSelectionLabel(
  label: string,
  selected: boolean
): string {
  return `${label}${selected ? ", selected" : ""}`;
}
