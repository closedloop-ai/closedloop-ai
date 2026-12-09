import { EVENT_INSERT_PARAM_CAP } from "./db-constants.js";

export function sqlValuesTuple(base: number, count: number): string {
  const cells: string[] = [];
  for (let i = 1; i <= count; i++) {
    cells.push(`$${base + i}`);
  }
  return `(${cells.join(", ")})`;
}

export function chunkRowsByParamCap(
  rows: unknown[][],
  columnCount: number
): unknown[][][] {
  for (const [rowIndex, row] of rows.entries()) {
    if (row.length !== columnCount) {
      throw new SqlValuesRowWidthError(rowIndex, columnCount, row.length);
    }
  }
  const rowsPerChunk = Math.max(
    1,
    Math.floor(EVENT_INSERT_PARAM_CAP / columnCount)
  );
  const chunks: unknown[][][] = [];
  for (let i = 0; i < rows.length; i += rowsPerChunk) {
    chunks.push(rows.slice(i, i + rowsPerChunk));
  }
  return chunks;
}

export function buildValuesTuples(rows: unknown[][]): {
  tuples: string[];
  params: unknown[];
} {
  const tuples: string[] = [];
  const params: unknown[] = [];
  for (const row of rows) {
    tuples.push(sqlValuesTuple(params.length, row.length));
    params.push(...row);
  }
  return { tuples, params };
}

class SqlValuesRowWidthError extends Error {
  constructor(rowIndex: number, expected: number, actual: number) {
    super(
      `SQL VALUES row at index ${rowIndex} has ${actual} columns; expected ${expected}`
    );
    this.name = "SqlValuesRowWidthError";
  }
}
