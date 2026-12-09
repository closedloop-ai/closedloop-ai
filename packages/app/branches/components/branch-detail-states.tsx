"use client";

import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link } from "@repo/navigation/link";
import { AlertCircleIcon, ArrowLeftIcon } from "lucide-react";
import { ArtifactDetailLoading } from "../../shared/components/artifact-detail-shell/artifact-detail-loading";
import { PageHeading } from "../../shared/components/page-heading";
import type { BranchBackLabel } from "../lib/branch-back-href";
import { BRANCH_DETAIL_LOADING_LABEL } from "../lib/branches-list-loading-labels";
import { BRANCH_ARTIFACT_ROUTE_CONFIG } from "./branch-artifact-routing";

export function BranchDetailLoading() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeading>{BRANCH_PAGE_HEADING}</PageHeading>
      <ArtifactDetailLoading
        header={null}
        label={BRANCH_DETAIL_LOADING_LABEL}
        route={BRANCH_ARTIFACT_ROUTE_CONFIG}
      />
    </div>
  );
}

const BRANCH_PAGE_HEADING = "Branch";

export function BranchDetailNotFound({
  backHref,
  backLabel,
}: {
  backHref: string;
  backLabel: BranchBackLabel;
}) {
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
      <PageHeading>{BRANCH_PAGE_HEADING}</PageHeading>
      <div className="w-full">
        <EmptyState
          className="py-16"
          description="The branch may not exist, or it has no captured sessions yet."
          icon={AlertCircleIcon}
          title="Branch not found"
        />
        <div className="mt-4 flex justify-center">
          <Link className="sd3-back" href={backHref}>
            <ArrowLeftIcon aria-hidden className="size-3.5" />
            Back to {backLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function BranchDetailProviderError({
  backHref,
  backLabel,
}: {
  backHref: string;
  backLabel: BranchBackLabel;
}) {
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
      <PageHeading>{BRANCH_PAGE_HEADING}</PageHeading>
      <div className="w-full">
        <EmptyState
          className="py-16"
          description="The branch provider could not be reached. Retry refresh, or check the provider connection."
          icon={AlertCircleIcon}
          title="Branch provider unavailable"
        />
        <div className="mt-4 flex justify-center">
          <Link className="sd3-back" href={backHref}>
            <ArrowLeftIcon aria-hidden className="size-3.5" />
            Back to {backLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
