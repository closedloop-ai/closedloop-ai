"use client";

import { SESSION_FACET_FILTER_PARAMS } from "../../lib/session-facet-filter-params";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../lib/session-filter-adapter";

export const SESSION_FACET_KEYS = Object.keys(
  SESSION_FACET_FILTER_PARAMS
) as readonly (keyof SessionFacetFilters)[];

export const CLEARED_SESSION_FACETS: SessionFacetFilters =
  DEFAULT_SESSION_FACET_FILTERS;

export function applyFacetToggle(
  current: readonly string[],
  rendered: readonly string[],
  value: string
): string[] {
  if (rendered.includes(value)) {
    return current.filter((candidate) => candidate !== value);
  }
  return current.includes(value) ? [...current] : [...current, value];
}

export function reconcileFacetChange(
  rendered: SessionFacetFilters,
  next: SessionFacetFilters
): (current: SessionFacetFilters) => SessionFacetFilters {
  const changed = SESSION_FACET_KEYS.filter(
    (key) => !isSameSelection(rendered[key], next[key])
  );
  const key = changed[0];
  if (changed.length !== 1 || key === undefined) {
    return () => next;
  }
  const flipped = symmetricDifference(rendered[key], next[key]);
  return (current) => {
    let values = current[key];
    for (const value of flipped) {
      values = applyFacetToggle(values, rendered[key], value);
    }
    return { ...current, [key]: values };
  };
}

function isSameSelection(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((value, index) => value === right[index])
  );
}

function symmetricDifference(
  left: readonly string[],
  right: readonly string[]
): string[] {
  const inLeft = new Set(left);
  const inRight = new Set(right);
  return [
    ...left.filter((value) => !inRight.has(value)),
    ...right.filter((value) => !inLeft.has(value)),
  ];
}
