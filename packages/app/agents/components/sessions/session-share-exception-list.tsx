"use client";

import { SessionSyncStatusBadge } from "@repo/app/agents/components/sessions/session-sync-status-badge";
import type { ShareAudience } from "@repo/app/shared/lib/share-audience";
import { SessionUploadState } from "@repo/app/shared/lib/upload-state";
import { Badge } from "@repo/design-system/components/ui/badge";
import { ToneBadge } from "@repo/design-system/components/ui/primitives/status-badge";
import { cn } from "@repo/design-system/lib/utils";
import { useId } from "react";

export const ShareExceptionPrecedence = {
  ExceptionWins: "exception-wins",
  ExclusionWins: "exclusion-wins",
} as const;
export type ShareExceptionPrecedence =
  (typeof ShareExceptionPrecedence)[keyof typeof ShareExceptionPrecedence];

export const ShareExceptionOutcome = {
  Applies: "applies",
  AppliesDespiteExclusion: "applies-despite-exclusion",
  BlockedByExclusion: "blocked-by-exclusion",
} as const;
export type ShareExceptionOutcome =
  (typeof ShareExceptionOutcome)[keyof typeof ShareExceptionOutcome];

export type SessionShareException = {
  id: string;
  sessionName: string;
  audience: ShareAudience;
  uploadState: SessionUploadState;
  excludedDirectory?: { id: string; label: string };
};

export type SessionShareExceptionListCopy = {
  heading: string;
  emptyText: string;
  audienceLabel: Record<ShareAudience, string>;
  uploadStateLabel: Record<SessionUploadState, string>;
  retryLabel: string;
  excludedDirectoryLabel: string;
  blockedLabel: string;
};

export type SessionShareExceptionListProps = {
  exceptions: readonly SessionShareException[];
  precedence: ShareExceptionPrecedence;
  copy: SessionShareExceptionListCopy;
  onRetryUpload: (exceptionId: string) => void;
  retryingIds?: readonly string[];
  className?: string;
};

export function resolveShareExceptionOutcome(
  exception: Pick<SessionShareException, "excludedDirectory">,
  precedence: ShareExceptionPrecedence
): ShareExceptionOutcome {
  if (!exception.excludedDirectory) {
    return ShareExceptionOutcome.Applies;
  }
  return precedence === ShareExceptionPrecedence.ExclusionWins
    ? ShareExceptionOutcome.BlockedByExclusion
    : ShareExceptionOutcome.AppliesDespiteExclusion;
}

export function SessionShareExceptionList({
  exceptions,
  precedence,
  copy,
  onRetryUpload,
  retryingIds = NO_IDS,
  className,
}: SessionShareExceptionListProps) {
  const headingId = useId();
  return (
    <section
      className={cn("flex flex-col gap-2", className)}
      data-precedence={precedence}
      data-testid="session-share-exception-list"
    >
      <p className="font-medium text-sm" id={headingId}>
        {copy.heading}
      </p>
      {exceptions.length === 0 ? (
        <p
          className="text-muted-foreground text-sm"
          data-testid="session-share-exception-list-empty"
        >
          {copy.emptyText}
        </p>
      ) : (
        <ul aria-labelledby={headingId} className="flex flex-col divide-y">
          {exceptions.map((exception) => (
            <ShareExceptionRow
              copy={copy}
              exception={exception}
              isRetrying={retryingIds.includes(exception.id)}
              key={exception.id}
              onRetryUpload={onRetryUpload}
              outcome={resolveShareExceptionOutcome(exception, precedence)}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ShareExceptionRow({
  exception,
  outcome,
  copy,
  onRetryUpload,
  isRetrying,
}: {
  exception: SessionShareException;
  outcome: ShareExceptionOutcome;
  copy: SessionShareExceptionListCopy;
  onRetryUpload: (exceptionId: string) => void;
  isRetrying: boolean;
}) {
  const { excludedDirectory } = exception;
  return (
    <li
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2"
      data-outcome={outcome}
      data-testid="session-share-exception-row"
    >
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-sm">{exception.sessionName}</span>
        <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground text-xs">
          <span data-slot="share-exception-audience">
            {copy.audienceLabel[exception.audience]}
          </span>
          {excludedDirectory ? (
            <>
              {" "}
              <Badge data-slot="share-exception-excluded" variant="neutral">
                {copy.excludedDirectoryLabel}
              </Badge>{" "}
              <span
                className="truncate"
                data-slot="share-exception-excluded-directory"
              >
                {excludedDirectory.label}
              </span>
            </>
          ) : null}
        </span>
      </div>
      {outcome === ShareExceptionOutcome.BlockedByExclusion ? (
        <ToneBadge
          className="shrink-0"
          data-testid="session-share-exception-blocked"
          label={copy.blockedLabel}
          tone="warning"
        />
      ) : (
        <UploadStateCell
          copy={copy}
          exception={exception}
          isRetrying={isRetrying}
          onRetryUpload={onRetryUpload}
        />
      )}
    </li>
  );
}

function UploadStateCell({
  exception,
  copy,
  onRetryUpload,
  isRetrying,
}: {
  exception: SessionShareException;
  copy: SessionShareExceptionListCopy;
  onRetryUpload: (exceptionId: string) => void;
  isRetrying: boolean;
}) {
  const { uploadState } = exception;
  const label = copy.uploadStateLabel[uploadState];
  if (uploadState === SessionUploadState.Failed) {
    return (
      <SessionSyncStatusBadge
        isRetrying={isRetrying}
        label={label}
        onRetry={() => onRetryUpload(exception.id)}
        retryLabel={copy.retryLabel}
        uploadState={uploadState}
      />
    );
  }
  return <SessionSyncStatusBadge label={label} uploadState={uploadState} />;
}

const NO_IDS: readonly string[] = [];
