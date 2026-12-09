import type { KpiStat } from "@closedloop-ai/loops-api/insights";
import {
  comparableKpi,
  KpiFormat,
  kpi,
  SizeCoveragePopulation,
  withSizeCoverage,
} from "@closedloop-ai/loops-api/insights";
import { CAPTURED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";

export type CapturedPrLocTotals = {
  totalLoc: number;
  klocCaptured: number | null;
  medianPrSize: number | null;
  scanned: number;
  prsWithoutKnownSize: number;
};

export function unsizedCapturedPrLocTotals(
  capturedPrCount: number
): CapturedPrLocTotals {
  return {
    totalLoc: 0,
    klocCaptured: null,
    medianPrSize: null,
    scanned: capturedPrCount,
    prsWithoutKnownSize: capturedPrCount,
  };
}

export type CapturedLocKpis = {
  kloc: KpiStat;
  loc: KpiStat;
  prsWithoutLoc: KpiStat;
  prsScanned: KpiStat;
  prSize: KpiStat;
};

export function capturedLocKpis(
  {
    totalLoc,
    klocCaptured,
    medianPrSize,
    scanned,
    prsWithoutKnownSize,
  }: CapturedPrLocTotals,
  deltas: { klocDeltaPct: number | null; prSizeDeltaPct: number | null }
): CapturedLocKpis {
  const coverageSub = (sub: string) =>
    withSizeCoverage(
      sub,
      scanned,
      prsWithoutKnownSize,
      SizeCoveragePopulation.Captured
    );
  return {
    kloc: comparableKpi(
      "kloc",
      "KLOC captured",
      klocCaptured,
      KpiFormat.Number,
      coverageSub("thousands of lines changed in captured PRs"),
      deltas.klocDeltaPct
    ),
    loc: comparableKpi(
      "loc",
      CAPTURED_LOC_LABEL,
      klocCaptured === null ? null : totalLoc,
      KpiFormat.Number,
      coverageSub("lines changed in captured PRs"),
      deltas.klocDeltaPct
    ),
    prsWithoutLoc: kpi(
      "capturedPrsWithoutLoc",
      "Captured PRs without size",
      prsWithoutKnownSize,
      KpiFormat.Number,
      "captured PRs the projection cannot size",
      true
    ),
    prsScanned: kpi(
      "capturedPrsScanned",
      "Captured PRs scanned",
      scanned,
      KpiFormat.Number,
      "captured PRs the size coverage is taken of",
      true
    ),
    prSize: comparableKpi(
      "pr-size",
      "Median captured PR size",
      medianPrSize,
      KpiFormat.Number,
      coverageSub("median lines changed per captured PR"),
      deltas.prSizeDeltaPct
    ),
  };
}
