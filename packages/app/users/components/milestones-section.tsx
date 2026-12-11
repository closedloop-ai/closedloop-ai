"use client";

import type {
  UserMilestone,
  UserProfileMilestones,
} from "@repo/api/src/types/user";
import { Alert, AlertTitle } from "@repo/design-system/components/ui/alert";
import { Card, CardContent } from "@repo/design-system/components/ui/card";
import { cn } from "@repo/design-system/lib/utils";
import { FileTextIcon, GitMergeIcon, type LucideIcon } from "lucide-react";
import {
  formatMilestoneEarned,
  MilestoneIcon,
  milestoneDetail,
  milestoneIcon,
  milestoneTitle,
} from "./milestone-display";

const MILESTONE_ICON_TONE = "text-primary";

const MILESTONE_ICON_COMPONENT: Record<MilestoneIcon, LucideIcon> = {
  [MilestoneIcon.GitMerge]: GitMergeIcon,
  [MilestoneIcon.FileText]: FileTextIcon,
};

type MilestonesSectionProps = {
  milestones: UserProfileMilestones | null;
  isLoading: boolean;
  isError: boolean;
};

export function MilestonesSection({
  milestones,
  isLoading,
  isError,
}: MilestonesSectionProps) {
  if (isLoading) {
    return null;
  }

  if (isError) {
    return (
      <MilestonesShell>
        <Alert variant="error">
          <AlertTitle>Couldn't load milestones</AlertTitle>
        </Alert>
      </MilestonesShell>
    );
  }

  const earned = milestones?.milestones ?? [];
  if (earned.length === 0) {
    return null;
  }

  return (
    <MilestonesShell>
      <MilestonesCard>
        <div className="divide-y divide-border">
          {earned.map((milestone) => (
            <AchievementRow
              key={`${milestone.kind}-${milestone.threshold}`}
              milestone={milestone}
            />
          ))}
        </div>
      </MilestonesCard>
    </MilestonesShell>
  );
}

function MilestonesShell({ children }: { children: React.ReactNode }) {
  return (
    <section aria-labelledby="milestones-heading" className="space-y-4">
      <div className="space-y-1">
        <h2
          className="font-semibold text-lg tracking-tight"
          id="milestones-heading"
        >
          Milestones
        </h2>
        <p className="text-muted-foreground text-sm">
          Lifetime milestones earned across all sessions
        </p>
      </div>
      {children}
    </section>
  );
}

function MilestonesCard({ children }: { children: React.ReactNode }) {
  return (
    <Card className="min-w-0 max-w-2xl">
      <CardContent className="min-w-0 px-4 py-4 sm:px-6">
        {children}
      </CardContent>
    </Card>
  );
}

function AchievementRow({ milestone }: { milestone: UserMilestone }) {
  const Icon = MILESTONE_ICON_COMPONENT[milestoneIcon(milestone.kind)];
  const earnedLabel = formatMilestoneEarned(milestone.earnedAt);
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <div className="min-w-0">
        <p className="flex items-center gap-1.5 text-sm">
          <Icon
            aria-hidden="true"
            className={cn("size-3.5 shrink-0", MILESTONE_ICON_TONE)}
          />
          <span className="truncate">{milestoneTitle(milestone)}</span>
        </p>
        <p className="text-muted-foreground text-xs">
          {milestoneDetail(milestone.kind)}
        </p>
      </div>
      {earnedLabel ? (
        <p className="shrink-0 text-muted-foreground text-xs">{earnedLabel}</p>
      ) : null}
    </div>
  );
}
