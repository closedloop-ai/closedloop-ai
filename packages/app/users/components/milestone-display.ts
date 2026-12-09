import { MilestoneKind, type UserMilestone } from "@repo/api/src/types/user";

export const MilestoneIcon = {
  GitMerge: "git-merge",
  FileText: "file-text",
} as const;
export type MilestoneIcon = (typeof MilestoneIcon)[keyof typeof MilestoneIcon];

type MilestoneDisplay = {
  icon: MilestoneIcon;
  detail: string;
  formatTitle: (threshold: number) => string;
};

const MILESTONE_DISPLAY: Record<MilestoneKind, MilestoneDisplay> = {
  [MilestoneKind.PrsLanded]: {
    icon: MilestoneIcon.GitMerge,
    detail: "Lifetime merged pull requests",
    formatTitle: (threshold) => `${threshold.toLocaleString()} PRs landed`,
  },
  [MilestoneKind.DocumentsCreated]: {
    icon: MilestoneIcon.FileText,
    detail: "Lifetime documents created",
    formatTitle: (threshold) =>
      `${threshold.toLocaleString()} documents created`,
  },
};

export function milestoneIcon(kind: MilestoneKind): MilestoneIcon {
  return MILESTONE_DISPLAY[kind].icon;
}

export function milestoneDetail(kind: MilestoneKind): string {
  return MILESTONE_DISPLAY[kind].detail;
}

export function milestoneTitle(milestone: UserMilestone): string {
  return MILESTONE_DISPLAY[milestone.kind].formatTitle(milestone.threshold);
}

export function formatMilestoneEarned(earnedAt: Date | string): string {
  const date = earnedAt instanceof Date ? earnedAt : new Date(earnedAt);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return date.toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
}
