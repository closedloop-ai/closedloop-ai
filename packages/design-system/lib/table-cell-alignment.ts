"use client";


import { createContext, useContext } from "react";

const TableCellAlignEndContext = createContext<boolean | null>(null);

export const TableCellAlignEndProvider = TableCellAlignEndContext.Provider;

export function useTableCellAlignEnd(
  declared: boolean | undefined,
  fallback: boolean
): boolean {
  const fromColumn = useContext(TableCellAlignEndContext);
  if (declared !== undefined) {
    return declared;
  }
  return fromColumn ?? fallback;
}
