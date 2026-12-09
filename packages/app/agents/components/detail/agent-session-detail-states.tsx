"use client";

import {
  SESSION_DETAIL_LOADING_LABEL,
  SESSION_DETAIL_LOADING_SLOT,
} from "@repo/app/agents/lib/session-detail-slots";
import { ApiError } from "@repo/app/shared/api/api-error";
import { ArtifactDetailLoading } from "@repo/app/shared/components/artifact-detail-shell/artifact-detail-loading";
import { PageHeading } from "@repo/app/shared/components/page-heading";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link } from "@repo/navigation/link";
import { AlertCircleIcon, ArrowLeftIcon } from "lucide-react";
import type { ReactNode } from "react";
import {
  SESSION_ARTIFACT_ROUTE_CONFIG,
  SESSION_ARTIFACT_TAB_LABELS,
} from "./session-artifact-routing";

export const SessionDetailErrorKind = {
  NotPresent: "not-present",
  ProviderError: "provider-error",
} as const;
export type SessionDetailErrorKind =
  (typeof SessionDetailErrorKind)[keyof typeof SessionDetailErrorKind];

export function classifySessionDetailError(
  error: unknown
): SessionDetailErrorKind {
  if (error instanceof ApiError && error.isNotFound()) {
    return SessionDetailErrorKind.NotPresent;
  }
  return SessionDetailErrorKind.ProviderError;
}

export function SessionDetailLoading() {
  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      data-slot={SESSION_DETAIL_LOADING_SLOT}
    >
      <PageHeading>{SESSION_PAGE_HEADING}</PageHeading>
      <ArtifactDetailLoading
        header={null}
        label={SESSION_DETAIL_LOADING_LABEL}
        route={SESSION_ARTIFACT_ROUTE_CONFIG}
        tabLabels={SESSION_ARTIFACT_TAB_LABELS}
      />
    </div>
  );
}

export function SessionDetailNotFound({ backHref }: { backHref: string }) {
  return (
    <SessionDetailStateShell>
      <EmptyState
        action={<BackToSessionsLink backHref={backHref} />}
        className="py-16"
        description="This session isn't in your history. It may have been deleted, or it hasn't synced yet."
        icon={AlertCircleIcon}
        title="Session not found"
      />
    </SessionDetailStateShell>
  );
}

export function SessionDetailProviderError({ backHref }: { backHref: string }) {
  return (
    <SessionDetailStateShell>
      <EmptyState
        action={<BackToSessionsLink backHref={backHref} />}
        className="py-16"
        description="This session couldn't be loaded right now. It still exists — refresh to try again."
        icon={AlertCircleIcon}
        title="Session unavailable"
      />
    </SessionDetailStateShell>
  );
}

function SessionDetailStateShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
      <PageHeading>{SESSION_PAGE_HEADING}</PageHeading>
      <div className="w-full">{children}</div>
    </div>
  );
}

const SESSION_PAGE_HEADING = "Session";

function BackToSessionsLink({ backHref }: { backHref: string }) {
  return (
    <Link className="sd3-back" href={backHref}>
      <ArrowLeftIcon aria-hidden className="size-3.5" />
      Back to Sessions
    </Link>
  );
}
