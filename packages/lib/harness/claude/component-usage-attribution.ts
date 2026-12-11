import { foldComponentUsage } from "../component-usage";
import type { NormalizedComponentUsage } from "../types";
import { foldDedupMap } from "../usage-dedup";
import { extractDedupedUsage } from "./claude-usage";

type UsageRecord = { entry: Record<string, unknown>; iso: string | null };

type AttributionTarget<T> = {
  key: string;
  at: string | null;
  target: T;
};

function attributionKey(value: string): string {
  return value.startsWith("/") ? value.slice(1) : value;
}

function foldInvocationUsage(
  records: readonly UsageRecord[]
): NormalizedComponentUsage | undefined {
  return foldComponentUsage(
    foldDedupMap(extractDedupedUsage([...records])).tokensByModel
  );
}

function groupRecordsByTarget<T>(
  openings: readonly AttributionTarget<T>[],
  records: readonly UsageRecord[]
): Map<T, UsageRecord[]> {
  const ordered = [...openings]
    .filter((opening) => opening.at !== null)
    .sort((left, right) => (left.at ?? "").localeCompare(right.at ?? ""));
  const grouped = new Map<T, UsageRecord[]>();
  const openByKey = new Map<string, T>();
  let next = 0;
  for (const record of records) {
    const iso = record.iso;
    while (
      next < ordered.length &&
      iso !== null &&
      (ordered[next].at ?? "") <= iso
    ) {
      openByKey.set(ordered[next].key, ordered[next].target);
      next += 1;
    }
    const stamped = record.entry.attributionSkill;
    if (typeof stamped !== "string" || stamped.length === 0) {
      continue;
    }
    const target = openByKey.get(attributionKey(stamped));
    if (target === undefined) {
      continue;
    }
    const bucket = grouped.get(target);
    if (bucket) {
      bucket.push(record);
    } else {
      grouped.set(target, [record]);
    }
  }
  return grouped;
}

export function attachComponentUsage(
  skills: Array<{
    name: string;
    normalizedName?: string;
    timestamp: string | null;
    usage?: NormalizedComponentUsage;
  }>,
  slashCommands: Array<{
    name: string;
    normalizedName?: string;
    timestamp: string;
    usage?: NormalizedComponentUsage;
  }>,
  assistantUsageRecords: readonly UsageRecord[]
): void {
  if (assistantUsageRecords.length === 0) {
    return;
  }
  const openings: AttributionTarget<{ usage?: NormalizedComponentUsage }>[] = [
    ...skills.map((skill) => ({
      key: attributionKey(skill.normalizedName ?? skill.name),
      at: skill.timestamp,
      target: skill,
    })),
    ...slashCommands.map((command) => ({
      key: attributionKey(command.normalizedName ?? command.name),
      at: command.timestamp,
      target: command,
    })),
  ];
  for (const [target, records] of groupRecordsByTarget(
    openings,
    assistantUsageRecords
  )) {
    const usage = foldInvocationUsage(records);
    if (usage) {
      target.usage = usage;
    }
  }
}
