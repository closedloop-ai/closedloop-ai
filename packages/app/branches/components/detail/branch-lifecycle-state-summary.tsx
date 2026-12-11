"use client";

import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { ArtifactStatusVocabulary } from "@repo/api/src/types/artifact-status-contract";
import {
  toArtifactStatusFromBranch,
  toArtifactStatusFromSession,
} from "@repo/api/src/types/artifact-status-mapping";
import {
  type BranchPageDetail,
  BranchStatus,
} from "@repo/api/src/types/branch";
import { monitoredActivityTargetUrl } from "@repo/api/src/types/monitored-activity-target";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import { DISPLAYED_SESSION_STATUS } from "@repo/api/src/types/session-status";
import { ArtifactStatus } from "@repo/app/shared/components/artifact-status/artifact-status";
import {
  SummaryCardRow,
  summaryCardClass,
} from "@repo/app/shared/components/summary-card-row";
import { ArtifactStatusVariant } from "@repo/app/shared/lib/artifact-status-view-contract";
import { formatRelativeTime } from "@repo/app/shared/lib/date-utils";
import { formatCompactDurationMs } from "@repo/app/shared/lib/sessions-timeline/format-compact-duration-ms";
import { CardDensity } from "@repo/design-system/components/ui/card-density";
import { CHIP_FOCUS_RING_CLASS } from "@repo/design-system/components/ui/chip";
import { MetricCard } from "@repo/design-system/components/ui/primitives/metric-card";
import { StatusAppearanceIcon } from "@repo/design-system/components/ui/status-icon-primitives";
import { ToneLabel } from "@repo/design-system/components/ui/tone-label";
import { ExternalLinkIcon } from "lucide-react";
import type { ReactNode } from "react";
import { BranchPRBadge } from "../branch-pr-badge";
import { BRANCH_COMMENT_PROVIDER_NAME } from "../comments/branch-comment-provenance-labels";
import {
  type BranchLifecycleCard,
  branchLifecycleCards,
} from "./branch-lifecycle-cards";
import {
  BRANCH_STALE_AFTER_MS,
  BranchLifecycleFamily,
  branchExpectedOutcome,
  branchLastActivityMs,
  branchLifecycleFamily,
  isBranchSessionRunning,
} from "./branch-lifecycle-outcome";

export function BranchLifecycleStateSummary({
  branch,
  detail,
  now,
}: Readonly<{
  branch: BranchPageDetail;
  detail: BranchPageDetail | null;
  now: number;
}>) {
  const family = branchLifecycleFamily(branch, now);
  const outcome = branchExpectedOutcome(branch, now);
  const cards = branchLifecycleCards({ branch, detail, family, now });
  return (
    <div className="flex flex-col gap-3">
      <section
        aria-label="Branch state"
        className={`flex flex-col gap-1.5 rounded-lg border p-3 ${FAMILY_FRAME_CLASS[family]}`}
        data-family={family}
      >
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <StateHeader branch={branch} family={family} now={now} />
          <span className="ml-auto">
            <BranchGitHubLink branch={branch} />
          </span>
        </div>
        {outcome ? (
          <p
            className="font-medium text-foreground text-sm"
            data-outcome={outcome.kind}
          >
            {outcome.text}
          </p>
        ) : null}
      </section>
      <SummaryCardRow density={CardDensity.Compact} wrapBelow>
        {cards.map((card) => (
          <MetricCard
            className={summaryCardClass(true)}
            key={card.label}
            label={card.label}
            unitLabel={unitLine(card)}
            value={card.value ?? undefined}
            valueUnavailable={card.value === null}
            valueUnavailableLabel={NO_VALUE}
          />
        ))}
      </SummaryCardRow>
    </div>
  );
}

const FAMILY_FRAME_CLASS: Record<BranchLifecycleFamily, string> = {
  [BranchLifecycleFamily.InProgress]: "border-info/25 bg-info/5",
  [BranchLifecycleFamily.Stale]: "border-warning/30 bg-warning/8",
  [BranchLifecycleFamily.Merged]: "border-success/25 bg-success/5",
};

const NO_VALUE = "—";

function BranchGitHubLink({
  branch,
}: Readonly<{ branch: BranchPageDetail }>): ReactNode {
  if (branch.prNumber !== null) {
    return (
      <BranchPRBadge
        prNumber={branch.prNumber}
        prState={branch.prState}
        prTitle={branch.prTitle}
        prUrl={branch.prUrl}
      />
    );
  }
  const href = branch.repoFullName
    ? monitoredActivityTargetUrl({
        kind: ArtifactRefTargetKind.Branch,
        repositoryFullName: branch.repoFullName,
        branchName: branch.branchName,
      })
    : undefined;
  if (!href) {
    return null;
  }
  return (
    <a
      className={`inline-flex items-center gap-1 rounded-sm text-muted-foreground text-xs hover:text-foreground hover:underline ${CHIP_FOCUS_RING_CLASS}`}
      href={href}
      rel="noreferrer"
      target="_blank"
    >
      View on {BRANCH_COMMENT_PROVIDER_NAME}
      <ExternalLinkIcon aria-hidden className="size-3" />
    </a>
  );
}

function StateHeader({
  branch,
  family,
  now,
}: Readonly<{
  branch: BranchPageDetail;
  family: BranchLifecycleFamily;
  now: number;
}>): ReactNode {
  if (family === BranchLifecycleFamily.Merged) {
    return (
      <ArtifactStatus
        variant={ArtifactStatusVariant.Display}
        view={{
          artifactId: branch.id,
          normalized: toArtifactStatusFromBranch(BranchStatus.Merged),
          raw: BranchStatus.Merged,
          vocabulary: ArtifactStatusVocabulary.Branch,
        }}
      />
    );
  }
  const running = branch.sessions.find(isBranchSessionRunning);
  if (running) {
    return (
      <>
        <ArtifactStatus
          variant={ArtifactStatusVariant.Display}
          view={{
            artifactId: running.sessionId,
            normalized: toArtifactStatusFromSession(
              DISPLAYED_SESSION_STATUS.ACTIVE
            ),
            raw: DISPLAYED_SESSION_STATUS.ACTIVE,
            vocabulary: ArtifactStatusVocabulary.Session,
          }}
        />
        <span className="text-muted-foreground">
          {running.name} · {running.ownerUserName} ·{" "}
          {formatRelativeTime(running.startedAt, { now })}
        </span>
      </>
    );
  }
  if (family === BranchLifecycleFamily.Stale) {
    const lastActivity = branchLastActivityMs(branch);
    return (
      <>
        <span className="inline-flex items-center gap-1.5">
          <StatusAppearanceIcon
            appearance="warning-exclamation"
            aria-hidden="true"
            label="Stale"
            size={16}
          />
          <ToneLabel variant="warning">Stale</ToneLabel>
        </span>
        {lastActivity === null ? null : (
          <span className="text-muted-foreground">
            for{" "}
            {formatCompactDurationMs(
              now - lastActivity - BRANCH_STALE_AFTER_MS
            )}
          </span>
        )}
      </>
    );
  }
  return (
    <>
      <ArtifactStatus
        variant={ArtifactStatusVariant.Display}
        view={{
          artifactId: branch.id,
          normalized: { root: ARTIFACT_STATUS_ROOT.InProgress },
          raw: null,
          vocabulary: ArtifactStatusVocabulary.Branch,
        }}
      />
      <span className="text-muted-foreground">No session running</span>
    </>
  );
}

function unitLine(card: BranchLifecycleCard): string | undefined {
  const parts = [card.unit, card.detail].filter((part): part is string =>
    Boolean(part)
  );
  return parts.length > 0 ? parts.join(" · ") : undefined;
}
