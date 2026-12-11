import type {
  DocumentListPageParams,
  FindDocumentsOptions,
} from "@repo/api/src/types/document";
import type { DocumentSummaryParams } from "@repo/api/src/types/document-metric-scope";
import {
  LIST_QUERY_EXPRESSION_PARAM,
  serializeListQueryExpression,
} from "@repo/api/src/types/list-query-expression";
import { isRecord } from "@repo/lib/harness/type-guards";

export function buildDocumentListSearchParams(
  searchParams:
    | FindDocumentsOptions
    | DocumentListPageParams
    | DocumentSummaryParams
): string {
  const params = new URLSearchParams();
  const summaryParams: DocumentSummaryParams = searchParams;
  for (const [key, value] of Object.entries(searchParams)) {
    if (value === undefined) {
      continue;
    }
    if (appendSpecialParam(params, key, value, summaryParams)) {
      continue;
    }
    if (key === "artifactIds" && Array.isArray(value) && value.length === 0) {
      params.set(key, "");
      continue;
    }
    if (Array.isArray(value)) {
      for (const element of value) {
        params.append(key, String(element));
      }
      continue;
    }
    params.set(key, value.toString());
  }
  return params.toString();
}

function appendDateWindow(params: URLSearchParams, value: unknown): void {
  if (!isRecord(value)) {
    return;
  }
  const { field, from, to } = value;
  if (
    typeof field !== "string" ||
    !(from instanceof Date) ||
    !(to instanceof Date)
  ) {
    return;
  }
  params.set("dateField", field);
  params.set("dateFrom", from.toISOString());
  params.set("dateTo", to.toISOString());
}

function appendSort(params: URLSearchParams, value: unknown): void {
  if (!isRecord(value)) {
    return;
  }
  const { key, direction } = value;
  if (typeof key !== "string" || typeof direction !== "string") {
    return;
  }
  params.set("sortBy", key);
  params.set("sortDir", direction);
}

function appendSpecialParam(
  params: URLSearchParams,
  key: string,
  value: unknown,
  summaryParams: DocumentSummaryParams
): boolean {
  if (key === "customFieldFilters") {
    params.set(key, JSON.stringify(value));
    return true;
  }
  if (key === LIST_QUERY_EXPRESSION_PARAM) {
    if (summaryParams.listQuery !== undefined) {
      params.set(key, serializeListQueryExpression(summaryParams.listQuery));
    }
    return true;
  }
  if (key === "dateWindow") {
    appendDateWindow(params, value);
    return true;
  }
  if (key === "sort") {
    appendSort(params, value);
    return true;
  }
  return false;
}
