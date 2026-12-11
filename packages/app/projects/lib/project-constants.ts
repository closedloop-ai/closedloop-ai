import { BranchStatus } from "@repo/api/src/types/branch";
import { DocumentType } from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import { BRANCH_STATUS_CONFIG } from "@repo/app/branches/lib/branch-row";
import {
  DOCUMENT_TYPE_BADGE_LABELS as DOCUMENT_TYPE_BADGE_LABELS_CANONICAL,
  DOCUMENT_TYPE_LABELS as DOCUMENT_TYPE_LABELS_CANONICAL,
} from "@repo/app/documents/lib/document-type-labels";
import {
  DOCUMENT_STATUS_LABELS,
  ISSUE_STATUS_LABELS,
} from "@repo/app/shared/lib/artifact-status-labels";
import type { StatusIconStatus } from "@repo/design-system/components/ui/status-icon";
import { resolveCompletionDisplay } from "@repo/design-system/lib/completion-percentage";
import {
  BoxIcon,
  FileIcon,
  FileTextIcon,
  LayoutTemplateIcon,
  ListCheckIcon,
} from "lucide-react";
import type * as React from "react";

export const ARTIFACT_STATUS_LABELS: Record<string, string> = {
  ...DOCUMENT_STATUS_LABELS,
  ...ISSUE_STATUS_LABELS,
};

export const DOCUMENT_TYPE_ICONS: Record<DocumentType, React.ElementType> = {
  [DocumentType.Prd]: FileIcon,
  [DocumentType.ImplementationPlan]: ListCheckIcon,
  [DocumentType.Template]: LayoutTemplateIcon,
  [DocumentType.Feature]: BoxIcon,
  [DocumentType.Doc]: FileTextIcon,
};

export const DOCUMENT_TYPE_LABELS = DOCUMENT_TYPE_LABELS_CANONICAL;

export const DOCUMENT_TYPE_COLORS: Record<
  DocumentType,
  { bg: string; text: string }
> = {
  [DocumentType.Prd]: {
    bg: "bg-blue-100 dark:bg-blue-900/50",
    text: "text-blue-700 dark:text-blue-300",
  },
  [DocumentType.ImplementationPlan]: {
    bg: "bg-emerald-100 dark:bg-emerald-900/50",
    text: "text-emerald-700 dark:text-emerald-300",
  },
  [DocumentType.Template]: {
    bg: "bg-indigo-100 dark:bg-indigo-900/50",
    text: "text-indigo-700 dark:text-indigo-300",
  },
  [DocumentType.Feature]: {
    bg: "bg-violet-100 dark:bg-violet-900/50",
    text: "text-violet-700 dark:text-violet-300",
  },
  [DocumentType.Doc]: {
    bg: "bg-slate-100 dark:bg-slate-800/50",
    text: "text-slate-700 dark:text-slate-300",
  },
};

export const DOCUMENT_TYPE_BADGE_LABELS = DOCUMENT_TYPE_BADGE_LABELS_CANONICAL;

export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  [ProjectStatus.NotStarted]: "Not Started",
  [ProjectStatus.InProgress]: "In Progress",
  [ProjectStatus.Completed]: "Completed",
  [ProjectStatus.Archived]: "Archived",
};

export const BRANCH_STATUS_LABELS: Record<BranchStatus, string> = {
  [BranchStatus.Open]: BRANCH_STATUS_CONFIG[BranchStatus.Open].label,
  [BranchStatus.Review]: BRANCH_STATUS_CONFIG[BranchStatus.Review].label,
  [BranchStatus.Merged]: BRANCH_STATUS_CONFIG[BranchStatus.Merged].label,
  [BranchStatus.Draft]: BRANCH_STATUS_CONFIG[BranchStatus.Draft].label,
  [BranchStatus.Blocked]: BRANCH_STATUS_CONFIG[BranchStatus.Blocked].label,
  [BranchStatus.Closed]: BRANCH_STATUS_CONFIG[BranchStatus.Closed].label,
};

export const BRANCH_STATUS_TO_ICON: Record<BranchStatus, StatusIconStatus> = {
  [BranchStatus.Open]: "in-progress",
  [BranchStatus.Review]: "in-progress",
  [BranchStatus.Merged]: "complete",
  [BranchStatus.Draft]: "in-progress",
  [BranchStatus.Blocked]: "in-progress",
  [BranchStatus.Closed]: "wont-do",
};

export const PROJECT_COMPLETION_POPULATION_PARTS = [
  "documents",
  "issues",
] as const;

export const PROJECT_COMPLETION_POPULATION_NOUN =
  PROJECT_COMPLETION_POPULATION_PARTS.join(" and ");

export function formatProjectCompletionSummary(percentage: number): string {
  const { percentage: display } = resolveCompletionDisplay(percentage);
  return `${display}% of ${PROJECT_COMPLETION_POPULATION_NOUN} complete`;
}

export const PROJECT_COMPLETION_EMPTY_SUMMARY = `No ${PROJECT_COMPLETION_POPULATION_PARTS.join(
  " or "
)} yet`;
