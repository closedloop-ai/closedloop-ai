"use client";

import type {
  User,
  UserContributionHeatmap,
  UserProfileHeadline,
} from "@repo/api/src/types/user";
import { DashboardCard } from "@repo/app/insights/components/overview/dashboard-card";
import { getUserDisplayName } from "@repo/app/shared/lib/user-utils";
import { MilestonesSection } from "@repo/app/users/components/milestones-section";
import { StandingSection } from "@repo/app/users/components/standing-section";
import {
  useUser,
  useUserContributionHeatmap,
  useUserProfileHeadline,
  useUserProfileMilestones,
  useUserProfileStanding,
} from "@repo/app/users/hooks/use-users";
import { Alert, AlertTitle } from "@repo/design-system/components/ui/alert";
import { AnalyticsRangeToggle } from "@repo/design-system/components/ui/analytics-range-toggle";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import dynamic from "next/dynamic";
import { type ReactNode, use, useMemo, useState } from "react";
import { Header } from "../../../components/header";
import { DocumentsByTypeChart } from "./components/documents-by-type-chart";
import { UserProfileHeader } from "./components/user-profile-header";
import {
  DEFAULT_PROFILE_RANGE,
  getProfileRangeStartIso,
  PROFILE_RANGE_LABELS,
  PROFILE_RANGE_SHORT_LABELS,
  PROFILE_RANGES,
  type ProfileRange,
  parseProfileRange,
} from "./lib/profile-range";

const ContributionHeatmap = dynamic(
  () =>
    import("@repo/app/users/components/contribution-heatmap").then(
      (mod) => mod.ContributionHeatmap
    ),
  { ssr: false }
);

type PageProps = {
  params: Promise<{ orgSlug: string; userId: string }>;
};

const SKELETON_KEYS = ["s1", "s2", "s3"];

const HEATMAP_WINDOW_LABEL = "Past year";

export default function UserProfilePage({ params }: PageProps) {
  const { orgSlug, userId } = use(params);
  const [range, setRange] = useState<ProfileRange>(DEFAULT_PROFILE_RANGE);

  const headlineFilters = useMemo(
    () => ({ startDate: getProfileRangeStartIso(range) }),
    [range]
  );

  const { data: user, isLoading: userLoading } = useUser(userId);

  const {
    data: headline,
    isLoading: headlineLoading,
    isError: headlineError,
  } = useUserProfileHeadline(userId, headlineFilters);
  const {
    data: heatmap,
    isLoading: heatmapLoading,
    isError: heatmapError,
  } = useUserContributionHeatmap(userId);

  const {
    data: standing,
    isLoading: standingLoading,
    isError: standingError,
  } = useUserProfileStanding(userId);
  const {
    data: milestones,
    isLoading: milestonesLoading,
    isError: milestonesError,
  } = useUserProfileMilestones(userId);

  const fullName = user ? getUserDisplayName(user) : "User";

  return (
    <>
      <Header
        breadcrumbs={[
          { label: "Users", href: `/${orgSlug}` },
          { label: fullName },
        ]}
        suppressPageHeading
      />
      <div className="flex min-h-0 flex-1 flex-col gap-8 overflow-auto p-6">
        <ProfileHeaderRow
          isLoading={userLoading}
          onRangeChange={setRange}
          range={range}
          user={user ?? null}
        />

        <HeadlineSection
          headline={headline ?? null}
          isError={headlineError}
          isLoading={headlineLoading}
          rangeLabel={PROFILE_RANGE_LABELS[range]}
        />

        <StandingSection
          isError={standingError}
          isLoading={standingLoading}
          standing={standing ?? null}
        />

        <ActivitySection
          artifacts={headline?.documentsByType ?? null}
          artifactsError={headlineError}
          artifactsLoading={headlineLoading}
          heatmap={heatmap ?? null}
          heatmapError={heatmapError}
          heatmapLoading={heatmapLoading}
          rangeLabel={PROFILE_RANGE_LABELS[range]}
        />

        <MilestonesSection
          isError={milestonesError}
          isLoading={milestonesLoading}
          milestones={milestones ?? null}
        />
      </div>
    </>
  );
}

function ProfileHeaderRow({
  isLoading,
  user,
  range,
  onRangeChange,
}: {
  isLoading: boolean;
  user: User | null;
  range: ProfileRange;
  onRangeChange: (range: ProfileRange) => void;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4">
      <ProfileIdentity isLoading={isLoading} user={user} />
      <RangeControl
        onRangeChange={onRangeChange}
        range={range}
        windowLabel={PROFILE_RANGE_LABELS[range]}
      />
    </div>
  );
}

function ProfileIdentity({
  isLoading,
  user,
}: {
  isLoading: boolean;
  user: User | null;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center gap-4">
        <Skeleton className="h-16 w-16 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-8 w-48" />
          <Skeleton className="h-4 w-64" />
        </div>
      </div>
    );
  }
  if (user) {
    return <UserProfileHeader user={user} />;
  }
  return (
    <Alert variant="error">
      <AlertTitle>User not found</AlertTitle>
    </Alert>
  );
}

function RangeControl({
  range,
  onRangeChange,
  windowLabel,
}: {
  range: ProfileRange;
  onRangeChange: (range: ProfileRange) => void;
  windowLabel: string;
}) {
  return (
    <div className="flex flex-col items-end gap-1">
      <AnalyticsRangeToggle
        onValueChange={(value) => onRangeChange(parseProfileRange(value))}
        options={PROFILE_RANGES.map((value) => ({
          value,
          label: PROFILE_RANGE_SHORT_LABELS[value],
        }))}
        value={range}
      />
      <p className="text-muted-foreground text-xs">
        Showing {windowLabel.toLowerCase()}
      </p>
    </div>
  );
}

function HeadlineSection({
  isLoading,
  isError,
  headline,
  rangeLabel,
}: {
  isLoading: boolean;
  isError: boolean;
  headline: UserProfileHeadline | null;
  rangeLabel: string;
}) {
  return (
    <section aria-labelledby="headline-stats-heading" className="space-y-4">
      <SectionHeading id="headline-stats-heading" windowLabel={rangeLabel}>
        Headline metrics
      </SectionHeading>
      <HeadlineGrid
        headline={headline}
        isError={isError}
        isLoading={isLoading}
      />
    </section>
  );
}

function HeadlineGrid({
  isLoading,
  isError,
  headline,
}: {
  isLoading: boolean;
  isError: boolean;
  headline: UserProfileHeadline | null;
}) {
  if (isLoading) {
    return (
      <div className="grid gap-4 md:grid-cols-3">
        {SKELETON_KEYS.map((key) => (
          <Skeleton className="h-28" key={key} />
        ))}
      </div>
    );
  }
  if (isError || !headline) {
    return (
      <Alert variant="error">
        <AlertTitle>Couldn't load headline metrics</AlertTitle>
      </Alert>
    );
  }
  return (
    <div className="grid gap-4 md:grid-cols-3">
      <StatTile label="Artifacts created" value={headline.totalDocuments} />
      <StatTile label="PRs landed" value={headline.totalPRsLanded} />
      <StatTile label="Comments" value={headline.totalComments} />
    </div>
  );
}

function ActivitySection({
  heatmap,
  heatmapLoading,
  heatmapError,
  artifacts,
  artifactsLoading,
  artifactsError,
  rangeLabel,
}: {
  heatmap: UserContributionHeatmap | null;
  heatmapLoading: boolean;
  heatmapError: boolean;
  artifacts: UserProfileHeadline["documentsByType"] | null;
  artifactsLoading: boolean;
  artifactsError: boolean;
  rangeLabel: string;
}) {
  return (
    <section aria-labelledby="activity-heading" className="space-y-4">
      <SectionHeading id="activity-heading">Activity</SectionHeading>
      <div className="space-y-4">
        <ActivityPanel
          description="Merged pull requests per day, past year"
          headingId="contributions-heading"
          title="Contributions"
          windowLabel={HEATMAP_WINDOW_LABEL}
        >
          <WidgetBody
            isError={heatmapError}
            isLoading={heatmapLoading}
            label="contributions"
          >
            <ContributionHeatmap data={heatmap?.contributionHeatmap ?? []} />
          </WidgetBody>
        </ActivityPanel>
        <ActivityPanel
          description="Artifacts created, grouped by type"
          headingId="artifacts-by-type-heading"
          title="Artifacts by type"
          windowLabel={rangeLabel}
        >
          <WidgetBody
            isError={artifactsError}
            isLoading={artifactsLoading}
            label="artifacts by type"
          >
            <DocumentsByTypeChart data={artifacts ?? []} />
          </WidgetBody>
        </ActivityPanel>
      </div>
    </section>
  );
}

function WidgetBody({
  isLoading,
  isError,
  label,
  children,
}: {
  isLoading: boolean;
  isError: boolean;
  label: string;
  children: ReactNode;
}) {
  if (isLoading) {
    return <Skeleton className="h-64" />;
  }
  if (isError) {
    return (
      <Alert variant="error">
        <AlertTitle>Couldn't load {label}</AlertTitle>
      </Alert>
    );
  }
  return <>{children}</>;
}

const STAT_CARD_CLASS_NAME = "[&_[data-slot='card-title']]:text-3xl";

function SectionHeading({
  id,
  windowLabel,
  children,
}: {
  id: string;
  windowLabel?: string;
  children: ReactNode;
}) {
  return (
    <h2
      className="flex items-baseline gap-2 font-semibold text-lg tracking-tight"
      id={id}
    >
      {children}
      {windowLabel ? (
        <span className="font-medium text-muted-foreground text-sm">
          {windowLabel}
        </span>
      ) : null}
    </h2>
  );
}

function ActivityPanel({
  title,
  description,
  headingId,
  windowLabel,
  children,
}: {
  title: string;
  description: string;
  headingId: string;
  windowLabel?: string;
  children: ReactNode;
}) {
  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="space-y-1">
        <div className="flex items-baseline gap-2">
          <h3 className="font-semibold text-base tracking-tight" id={headingId}>
            {title}
          </h3>
          {windowLabel ? (
            <span className="font-medium text-muted-foreground text-sm">
              {windowLabel}
            </span>
          ) : null}
        </div>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      <DashboardCard
        contentClassName="overflow-x-auto"
        contentHasOwnTitle
        expandLabel={title}
      >
        {children}
      </DashboardCard>
    </section>
  );
}

function StatTile({ label, value }: { label: string; value: number }) {
  return (
    <MetricCard className={STAT_CARD_CLASS_NAME} label={label} value={value} />
  );
}
