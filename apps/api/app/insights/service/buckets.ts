import { GITHUB_PR_STATE_LABELS } from "@repo/api/src/types/github";
import type {
  CategoryBucket,
  TimeSeries,
  TimeSeriesSeries,
} from "@repo/api/src/types/insights";
import { MERGED_LOC_LABEL } from "@repo/api/src/types/insights-loc-terminology-flag";
import { GitHubPRState } from "@repo/database";
import { mergedPullRequestLoc } from "@repo/lib/pull-requests/merged-pr-twin-resolution";
import { eachDayKey, makeDayKey } from "../lib/daily-buckets";
import type { MergedPrRow } from "../merged-pr-queries";

export function bucketByLabelCounts(
  entries: { label: string; value: number }[]
): CategoryBucket[] {
  const counts = new Map<string, number>();
  for (const { label, value } of entries) {
    counts.set(label, (counts.get(label) ?? 0) + value);
  }
  return [...counts.entries()]
    .map(([label, value]) => ({ key: label, label, value }))
    .sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));
}

export function buildPrByRepoBuckets(
  dedupedMerged: MergedPrRow[],
  scanned: MergedPrRow[]
): { label: string; value: number }[] {
  const canonicalByKey = new Map<string, string>();
  for (const pr of scanned) {
    const canonicalName = pr.repository?.name;
    if (canonicalName) {
      canonicalByKey.set(canonicalName.toLowerCase(), canonicalName);
    }
  }
  const byKey = new Map<string, { label: string; value: number }>();
  for (const pr of dedupedMerged) {
    const label =
      pr.repository?.name ?? pr.repositoryFullName?.split("/").at(-1) ?? null;
    if (!label) {
      continue;
    }
    const key = label.toLowerCase();
    const existing = byKey.get(key);
    if (existing) {
      existing.value += 1;
    } else {
      byKey.set(key, { label: canonicalByKey.get(key) ?? label, value: 1 });
    }
  }
  return [...byKey.values()];
}

export function bucketCountByDay(
  dates: Date[],
  start: Date,
  end: Date,
  series: TimeSeriesSeries,
  timeZone?: string
): TimeSeries {
  const toKey = makeDayKey(timeZone);
  const counts = new Map<string, number>();
  for (const date of dates) {
    if (date >= start && date <= end) {
      const key = toKey(date);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  const points = eachDayKey(start, end, timeZone).map((date) => ({
    date,
    values: { [series.key]: counts.get(date) ?? 0 },
  }));
  return { series: [series], points };
}

export function bucketKlocByDay(
  dedupedMerged: MergedPrRow[],
  start: Date,
  end: Date,
  timeZone?: string
): TimeSeries {
  const toKey = makeDayKey(timeZone);
  const counts = new Map<string, number>();
  for (const pr of dedupedMerged) {
    if (!(pr.mergedAt && pr.mergedAt >= start && pr.mergedAt <= end)) {
      continue;
    }
    const loc = mergedPullRequestLoc(pr);
    if (loc === null) {
      continue;
    }
    const key = toKey(pr.mergedAt);
    counts.set(key, (counts.get(key) ?? 0) + loc / 1000);
  }
  const points = eachDayKey(start, end, timeZone).map((date) => ({
    date,
    values: { kloc: round(counts.get(date) ?? 0, 1) },
  }));
  return { series: [{ key: "kloc", label: "KLOC merged" }], points };
}

export function bucketLocByDay(
  dedupedMerged: MergedPrRow[],
  start: Date,
  end: Date,
  timeZone?: string
): TimeSeries {
  const toKey = makeDayKey(timeZone);
  const counts = new Map<string, number>();
  for (const pr of dedupedMerged) {
    if (!(pr.mergedAt && pr.mergedAt >= start && pr.mergedAt <= end)) {
      continue;
    }
    const loc = mergedPullRequestLoc(pr);
    if (loc === null) {
      continue;
    }
    const key = toKey(pr.mergedAt);
    counts.set(key, (counts.get(key) ?? 0) + loc);
  }
  const points = eachDayKey(start, end, timeZone).map((date) => ({
    date,
    values: { loc: counts.get(date) ?? 0 },
  }));
  return { series: [{ key: "loc", label: MERGED_LOC_LABEL }], points };
}

export function mergedStateBuckets(mergedCount: number): CategoryBucket[] {
  if (mergedCount === 0) {
    return [];
  }
  return [
    {
      key: GitHubPRState.MERGED,
      label: GITHUB_PR_STATE_LABELS[GitHubPRState.MERGED],
      value: mergedCount,
    },
  ];
}

export function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}
