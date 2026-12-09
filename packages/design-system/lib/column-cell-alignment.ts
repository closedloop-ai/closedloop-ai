"use client";


import { ColumnAlignment } from "@closedloop-ai/design-system/lib/column-registry";

export function resolveCellAlignEnd(
  align: ColumnAlignment | undefined,
  enabled: boolean
): boolean | null {
  if (enabled && align !== undefined) {
    return align === ColumnAlignment.End;
  }
  return null;
}
