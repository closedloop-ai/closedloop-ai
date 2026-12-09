import { DocumentColumn } from "../use-column-visibility";

export const STORAGE_KEY = "test:columns";
export const ORDER_KEY = "test:column-order";

export const COLUMNS = [
  DocumentColumn.Type,
  DocumentColumn.Assignee,
  DocumentColumn.Priority,
] as const;
