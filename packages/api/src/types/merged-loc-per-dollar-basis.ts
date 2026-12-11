import {
  LOC_PER_DOLLAR_LABEL,
  MERGED_LOC_PER_DOLLAR_LABEL,
} from "../utils/loc-per-dollar.ts";

export const MergedLocPerDollarBasis = {
  MergedLinesOverTotalCost: "merged_lines_over_total_cost",
} as const;
export type MergedLocPerDollarBasis =
  (typeof MergedLocPerDollarBasis)[keyof typeof MergedLocPerDollarBasis];

const HOW_BY_BASIS: Record<MergedLocPerDollarBasis, string> = {
  [MergedLocPerDollarBasis.MergedLinesOverTotalCost]:
    "Merged gross lines divided by the total estimated cost across matched sessions.",
};

export const MERGED_LOC_PER_DOLLAR_HOW_WITHOUT_BASIS =
  "Merged gross lines divided by the total estimated cost across matched sessions.";

export const MERGED_LOC_PER_DOLLAR_HOW_UNRECOGNIZED_BASIS =
  "This figure was computed on a basis this version of the app does not recognize.";

export function resolveMergedLocPerDollarHow(
  basis: string | undefined
): string {
  return resolveBasisCopy(
    basis,
    HOW_BY_BASIS,
    MERGED_LOC_PER_DOLLAR_HOW_WITHOUT_BASIS,
    MERGED_LOC_PER_DOLLAR_HOW_UNRECOGNIZED_BASIS
  );
}

function isMergedLocPerDollarBasis(
  value: string
): value is MergedLocPerDollarBasis {
  return Object.hasOwn(HOW_BY_BASIS, value);
}

const WHAT_BY_BASIS: Record<MergedLocPerDollarBasis, string> = {
  [MergedLocPerDollarBasis.MergedLinesOverTotalCost]:
    "Lines of code merged per dollar, output efficiency. Higher is better.",
};

export const MERGED_LOC_PER_DOLLAR_WHAT_WITHOUT_BASIS =
  "Lines of code merged per dollar, output efficiency. Higher is better.";

export const MERGED_LOC_PER_DOLLAR_WHAT_UNRECOGNIZED_BASIS =
  "Numerator and denominator are not stated by this response.";

export function resolveMergedLocPerDollarWhat(
  basis: string | undefined
): string {
  return resolveBasisCopy(
    basis,
    WHAT_BY_BASIS,
    MERGED_LOC_PER_DOLLAR_WHAT_WITHOUT_BASIS,
    MERGED_LOC_PER_DOLLAR_WHAT_UNRECOGNIZED_BASIS
  );
}

const LABEL_BY_BASIS: Record<MergedLocPerDollarBasis, string> = {
  [MergedLocPerDollarBasis.MergedLinesOverTotalCost]: LOC_PER_DOLLAR_LABEL,
};

const CANONICAL_LABEL_BY_BASIS: Record<MergedLocPerDollarBasis, string> = {
  [MergedLocPerDollarBasis.MergedLinesOverTotalCost]:
    MERGED_LOC_PER_DOLLAR_LABEL,
};

export const MERGED_LOC_PER_DOLLAR_LABEL_WITHOUT_BASIS = LOC_PER_DOLLAR_LABEL;

export const MERGED_LOC_PER_DOLLAR_LABEL_UNRECOGNIZED_BASIS =
  "Efficiency ratio";

export function resolveMergedLocPerDollarLabel(
  basis: string | undefined
): string {
  return resolveBasisCopy(
    basis,
    LABEL_BY_BASIS,
    MERGED_LOC_PER_DOLLAR_LABEL_WITHOUT_BASIS,
    MERGED_LOC_PER_DOLLAR_LABEL_UNRECOGNIZED_BASIS
  );
}

export function resolveCanonicalMergedLocPerDollarLabel(
  basis: string | undefined
): string {
  return resolveBasisCopy(
    basis,
    CANONICAL_LABEL_BY_BASIS,
    MERGED_LOC_PER_DOLLAR_LABEL,
    MERGED_LOC_PER_DOLLAR_LABEL_UNRECOGNIZED_BASIS
  );
}

const DETAIL_BY_BASIS: Record<MergedLocPerDollarBasis, string> = {
  [MergedLocPerDollarBasis.MergedLinesOverTotalCost]:
    "across sessions in range",
};

export const MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS =
  "across sessions in range";

export const MERGED_LOC_PER_DOLLAR_DETAIL_UNRECOGNIZED_BASIS =
  "scope not stated";

export function resolveMergedLocPerDollarDetail(
  basis: string | undefined
): string {
  return resolveBasisCopy(
    basis,
    DETAIL_BY_BASIS,
    MERGED_LOC_PER_DOLLAR_DETAIL_WITHOUT_BASIS,
    MERGED_LOC_PER_DOLLAR_DETAIL_UNRECOGNIZED_BASIS
  );
}

export const MERGED_LOC_PER_DOLLAR_NUMERATOR = "merged gross lines";

export const MERGED_LOC_PER_DOLLAR_DENOMINATOR =
  "the total estimated cost across matched sessions";

function resolveBasisCopy(
  basis: string | undefined,
  stated: Record<MergedLocPerDollarBasis, string>,
  absent: string,
  unrecognized: string
): string {
  if (basis === undefined) {
    return absent;
  }
  if (isMergedLocPerDollarBasis(basis)) {
    return stated[basis];
  }
  return unrecognized;
}
