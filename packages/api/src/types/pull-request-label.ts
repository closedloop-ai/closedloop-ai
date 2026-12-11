import { z } from "zod";
import { TagColor } from "./tag.ts";

export type PullRequestLabelSpec = {
  name: string;
  color: string;
  description?: string;
};

export const PullRequestLabelLimit = {
  MaxNameLength: 50,
  MaxDescriptionLength: 100,
  ApplyBatchSize: 25,
  MaxLabelsPerPullRequest: 100,
} as const;

const LABEL_COLOR_REGEX = /^[0-9a-f]{6}$/;

export const pullRequestLabelSpecValidator = z.object({
  name: z.string().trim().min(1).max(PullRequestLabelLimit.MaxNameLength),
  color: z
    .string()
    .trim()
    .toLowerCase()
    .regex(LABEL_COLOR_REGEX, "color must be a 6-digit hex without '#'"),
  description: z
    .string()
    .trim()
    .max(PullRequestLabelLimit.MaxDescriptionLength)
    .optional(),
});

export const pullRequestLabelSpecListValidator = z
  .array(pullRequestLabelSpecValidator)
  .max(PullRequestLabelLimit.MaxLabelsPerPullRequest);

export const DEFAULT_TAG_LABEL_COLOR = "ededed";

export const TAG_COLOR_LABEL_HEX: Record<TagColor, string> = {
  [TagColor.Red]: "ef4444",
  [TagColor.Rose]: "f43f5e",
  [TagColor.Orange]: "f97316",
  [TagColor.Amber]: "f59e0b",
  [TagColor.Yellow]: "eab308",
  [TagColor.Lime]: "84cc16",
  [TagColor.Green]: "22c55e",
  [TagColor.Emerald]: "10b981",
  [TagColor.Teal]: "14b8a6",
  [TagColor.Cyan]: "06b6d4",
  [TagColor.Sky]: "0ea5e9",
  [TagColor.Blue]: "3b82f6",
  [TagColor.Indigo]: "6366f1",
  [TagColor.Violet]: "8b5cf6",
  [TagColor.Purple]: "a855f7",
  [TagColor.Pink]: "ec4899",
};

export const TAG_LABEL_DESCRIPTION = "Closedloop tag";

export function normalizePullRequestLabelName(name: string): string {
  return name.trim().toLowerCase();
}

export function resolveTagLabelColor(color: string): string {
  if (!Object.hasOwn(TAG_COLOR_LABEL_HEX, color)) {
    return DEFAULT_TAG_LABEL_COLOR;
  }
  return TAG_COLOR_LABEL_HEX[color as TagColor];
}

export function tagToPullRequestLabel(
  tag: TagLabelSource
): PullRequestLabelSpec | null {
  const name = tag.name.trim().slice(0, PullRequestLabelLimit.MaxNameLength);
  if (name.length === 0) {
    return null;
  }
  return {
    name,
    color: resolveTagLabelColor(tag.color),
    description: TAG_LABEL_DESCRIPTION,
  };
}

export function mapTagsToPullRequestLabels(
  tags: readonly TagLabelSource[]
): PullRequestLabelMapping {
  const seen = new Set<string>();
  const labels: PullRequestLabelSpec[] = [];
  const droppedTagNames: string[] = [];
  let rejectedCount = 0;
  for (const tag of tags) {
    const label = tagToPullRequestLabel(tag);
    if (!label) {
      rejectedCount++;
      continue;
    }
    const key = normalizePullRequestLabelName(label.name);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    if (labels.length >= PullRequestLabelLimit.MaxLabelsPerPullRequest) {
      droppedTagNames.push(label.name);
      continue;
    }
    labels.push(label);
  }
  return { labels, droppedTagNames, rejectedCount };
}

export function batchPullRequestLabels(
  labels: readonly PullRequestLabelSpec[]
): PullRequestLabelSpec[][] {
  const batches: PullRequestLabelSpec[][] = [];
  for (
    let index = 0;
    index < labels.length;
    index += PullRequestLabelLimit.ApplyBatchSize
  ) {
    batches.push(
      labels.slice(index, index + PullRequestLabelLimit.ApplyBatchSize)
    );
  }
  return batches;
}

export function parsePullRequestLabelSpecList(
  value: unknown
): PullRequestLabelMapping {
  const parsedArray = z.array(z.unknown()).safeParse(value);
  if (!parsedArray.success) {
    return { labels: [], droppedTagNames: [], rejectedCount: 0 };
  }
  const labels: PullRequestLabelSpec[] = [];
  const droppedTagNames: string[] = [];
  let rejectedCount = 0;
  for (const entry of parsedArray.data) {
    const parsed = pullRequestLabelSpecValidator.safeParse(entry);
    if (!parsed.success) {
      rejectedCount++;
      continue;
    }
    if (labels.length >= PullRequestLabelLimit.MaxLabelsPerPullRequest) {
      droppedTagNames.push(parsed.data.name);
      continue;
    }
    labels.push(parsed.data);
  }
  return { labels, droppedTagNames, rejectedCount };
}

export function pullRequestLabelsToAdd(
  currentLabelNames: readonly string[],
  desiredLabels: readonly PullRequestLabelSpec[]
): PullRequestLabelSpec[] {
  const current = new Set(currentLabelNames.map(normalizePullRequestLabelName));
  return desiredLabels.filter(
    (label) => !current.has(normalizePullRequestLabelName(label.name))
  );
}

export type TagLabelSource = {
  name: string;
  color: string;
};

export type PullRequestLabelMapping = {
  labels: PullRequestLabelSpec[];
  droppedTagNames: string[];
  rejectedCount: number;
};
