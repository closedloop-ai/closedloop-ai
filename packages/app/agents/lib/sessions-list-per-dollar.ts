import {
  NumeratorProvider,
  perDollarShortLabelFor,
} from "@repo/api/src/types/numerator-provider";
import {
  formatLocPerDollar,
  formatPenseroPointsPerDollar,
} from "@repo/app/shared/lib/format-utils";
import { LOC_PER_DOLLAR_CARD_DETAIL } from "./sessions-summary-card-details";

export type SessionsListPerDollar = {
  readonly providerId: NumeratorProvider;
  readonly value: number | null;
  readonly label: string;
  readonly detail: string;
  readonly format: (value: number | null | undefined) => string;
  readonly info: { readonly what: string; readonly how: string };
};

export type SessionsLocPerDollarCopy = {
  readonly label: string;
  readonly detail: string;
  readonly what: string;
  readonly how: string;
};

export function resolveSessionsListPerDollar(
  usage:
    | {
        readonly penseroPointsPerDollar?: number;
      }
    | undefined,
  options: {
    readonly locValue: number | null;
    readonly locCopy: SessionsLocPerDollarCopy;
  }
): SessionsListPerDollar {
  const points = usage?.penseroPointsPerDollar;
  if (typeof points === "number" && Number.isFinite(points)) {
    return {
      providerId: NumeratorProvider.Pensero,
      value: points,
      label: perDollarShortLabelFor(NumeratorProvider.Pensero),
      detail: LOC_PER_DOLLAR_CARD_DETAIL,
      format: formatPenseroPointsPerDollar,
      info: {
        what: "Pensero delivery points per dollar, output efficiency. Higher is better.",
        how: "Every role's share of each Pensero-scored interaction on the branches these sessions touched, counted once per interaction, divided by the total estimated cost across matched sessions. Pensero delivery history is swept backwards and is never provably complete, so this total is a lower bound.",
      },
    };
  }
  return {
    providerId: NumeratorProvider.Loc,
    value: options.locValue,
    label: options.locCopy.label,
    detail: options.locCopy.detail,
    format: formatLocPerDollar,
    info: { what: options.locCopy.what, how: options.locCopy.how },
  };
}
