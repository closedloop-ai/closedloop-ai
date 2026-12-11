"use client";

import type { TableDateRangeOption } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import type { Dispatch, SetStateAction } from "react";
import { useMemo } from "react";
import { useRememberedSetter } from "../../../../remembered-view/use-remembered-setter";
import { DATE_RANGES } from "./artifact-list-model";

export const DEFAULT_ARTIFACT_DATE_RANGE = "30d";

export type ArtifactDateDimension =
  | { readonly present: false }
  | {
      readonly present: true;
      readonly range: string;
      readonly setRange: Dispatch<SetStateAction<string>>;
    };

const ABSENT_ARTIFACT_DATE_DIMENSION: ArtifactDateDimension = {
  present: false,
};

export type RememberedArtifactDateRange = {
  readonly range: string | null;
  readonly setRange: (range: string) => void;
};

export function useArtifactDateDimension(
  present: boolean,
  defaultRange: string,
  remembered: RememberedArtifactDateRange
): ArtifactDateDimension {
  const range = validArtifactDateRange(remembered.range, defaultRange);
  const setRange = useRememberedSetter(range, remembered.setRange);
  return useMemo(
    () =>
      present
        ? ({ present: true, range, setRange } as const)
        : ABSENT_ARTIFACT_DATE_DIMENSION,
    [present, range, setRange]
  );
}

export function validArtifactDateRange(
  value: unknown,
  fallback: string
): string {
  return typeof value === "string" && isArtifactDateRange(value)
    ? value
    : fallback;
}

export function isArtifactDateRange(value: string | null): value is string {
  return DATE_RANGES.some((candidate) => candidate.value === value);
}

export function withinArtifactDateDimension(
  dimension: ArtifactDateDimension,
  updatedAgoMinutes: number
): boolean {
  if (!dimension.present) {
    return true;
  }
  const days =
    dimension.range === "all"
      ? Number.POSITIVE_INFINITY
      : Number(dimension.range.slice(0, -1));
  return updatedAgoMinutes <= days * 24 * 60;
}

export function artifactDateComparisonLabel(
  dimension: ArtifactDateDimension
): string {
  if (!(dimension.present && dimension.range !== "all")) {
    return "vs. prior period";
  }
  return `vs. prior ${dimension.range.slice(0, -1)} days`;
}

export const ARTIFACT_DATE_RANGE_OPTIONS: readonly TableDateRangeOption[] =
  DATE_RANGES.map((range) => ({
    label: range.label,
    shortLabel: range.value === "all" ? "All" : range.value,
    value: range.value,
  }));

export const ARTIFACT_DATE_FILTER_LABEL = "Artifact updated within time period";
