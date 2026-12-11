"use client";

import { useMemo } from "react";
import {
  commitFilterKey,
  commitFilterValue,
  commitMemberMention,
  type FilterKeySuggestion,
  filterKeySuggestions,
  filterStaticValues,
  IntellisenseMode,
  type IntellisenseState,
  intellisenseStateAt,
} from "../lib/search-intellisense";
import {
  filterSuggestionOptions,
  type SuggestionOption,
  type SuggestionsResult,
  useMemberSuggestions,
  useProjectSuggestions,
} from "./use-search-suggestions";

export type IntellisenseRow =
  | { kind: "key"; suggestion: FilterKeySuggestion }
  | { kind: "value"; value: string }
  | { kind: "dynamic-value"; option: SuggestionOption }
  | { kind: "member"; option: SuggestionOption };

export type IntellisenseView = {
  isOpen: boolean;
  mode: IntellisenseState["mode"];
  rows: IntellisenseRow[];
  isLoading: boolean;
  isError: boolean;
  commitRow: (index: number) => { text: string; caret: number } | null;
};

const DYNAMIC_VALUE_LIMIT = 8;
const STATIC_VALUE_LIMIT = 8;

function isMemberMode(state: IntellisenseState): boolean {
  return state.mode === IntellisenseMode.Members;
}

function isProjectMode(state: IntellisenseState): boolean {
  return state.mode === IntellisenseMode.DynamicValues;
}

function keyRows(filter: string): IntellisenseRow[] {
  return filterKeySuggestions(filter).map((suggestion) => ({
    kind: "key" as const,
    suggestion,
  }));
}

function staticValueRows(state: IntellisenseState): IntellisenseRow[] {
  const values = filterStaticValues(state.staticValues ?? [], state.filter);
  return values.slice(0, STATIC_VALUE_LIMIT).map((value) => ({
    kind: "value" as const,
    value,
  }));
}

function memberRows(
  options: SuggestionOption[],
  filter: string
): IntellisenseRow[] {
  return filterSuggestionOptions(options, filter)
    .slice(0, DYNAMIC_VALUE_LIMIT)
    .map((option) => ({ kind: "member" as const, option }));
}

function dynamicValueRows(
  options: SuggestionOption[],
  filter: string
): IntellisenseRow[] {
  return filterSuggestionOptions(options, filter)
    .slice(0, DYNAMIC_VALUE_LIMIT)
    .map((option) => ({ kind: "dynamic-value" as const, option }));
}

function buildRows(
  state: IntellisenseState,
  dynamic: SuggestionsResult
): IntellisenseRow[] {
  switch (state.mode) {
    case IntellisenseMode.FilterKeys:
      return keyRows(state.filter);
    case IntellisenseMode.StaticValues:
      return staticValueRows(state);
    case IntellisenseMode.DynamicValues:
      return dynamicValueRows(dynamic.options, state.filter);
    case IntellisenseMode.Members:
      return memberRows(dynamic.options, state.filter);
    default:
      return [];
  }
}

function commitRowAt(
  raw: string,
  state: IntellisenseState,
  rows: IntellisenseRow[],
  index: number
): { text: string; caret: number } | null {
  const row = rows[index];
  if (!row) {
    return null;
  }
  if (row.kind === "key") {
    return commitFilterKey(raw, state.token, row.suggestion.meta);
  }
  if (row.kind === "member") {
    return commitMemberMention(raw, state.token, row.option.value);
  }
  if (!(state.keyMeta && state.operator)) {
    return null;
  }
  const value = row.kind === "value" ? row.value : row.option.value;
  return commitFilterValue(
    raw,
    state.token,
    state.keyMeta,
    state.operator,
    value
  );
}

export function useSearchIntellisense(
  raw: string,
  caret: number
): IntellisenseView {
  const state = useMemo(() => intellisenseStateAt(raw, caret), [raw, caret]);

  const members = useMemberSuggestions(isMemberMode(state));
  const projects = useProjectSuggestions(isProjectMode(state));
  const dynamic = isMemberMode(state) ? members : projects;

  const rows = useMemo(() => buildRows(state, dynamic), [state, dynamic]);

  const isDynamic =
    state.mode === IntellisenseMode.Members ||
    state.mode === IntellisenseMode.DynamicValues;
  const isLoading = isDynamic && dynamic.isLoading;
  const isError = isDynamic && dynamic.isError;

  const isStructured = state.mode !== IntellisenseMode.FreeText;
  const isOpen = isStructured && (rows.length > 0 || isLoading || isError);

  return {
    isOpen,
    mode: state.mode,
    rows,
    isLoading,
    isError,
    commitRow: (index: number) => commitRowAt(raw, state, rows, index),
  };
}
