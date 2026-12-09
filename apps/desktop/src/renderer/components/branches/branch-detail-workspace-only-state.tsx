import { EmptyState } from "@closedloop-ai/design-system/components/ui/empty-state";
import type { BranchBackLabel } from "@repo/app/branches/lib/branch-back-href";
import { PageHeading } from "@repo/app/shared/components/page-heading";
import { Link } from "@repo/navigation/link";
import { ArrowLeftIcon, GitBranchIcon } from "lucide-react";
import { DESKTOP_LOCAL_READ_REASON_COPY } from "../../shared-agent-sessions/desktop-app-core-mode";
import { useDesktopLocalReadReason } from "../../shared-agent-sessions/desktop-app-core-provider";

const CLOUD_ARTIFACT_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const BRANCH_PAGE_HEADING = "Branch";

export function isCloudBranchArtifactId(id: string): boolean {
  return CLOUD_ARTIFACT_ID_PATTERN.test(id);
}

export function BranchDetailWorkspaceOnlyState({
  backHref,
  backLabel,
}: {
  backHref: string;
  backLabel: BranchBackLabel;
}) {
  const localReadReason = useDesktopLocalReadReason();
  const reason = localReadReason
    ? `${DESKTOP_LOCAL_READ_REASON_COPY[localReadReason]} `
    : "";
  return (
    <div className="flex min-h-0 flex-1 overflow-auto p-4 sm:p-6">
      <PageHeading>{BRANCH_PAGE_HEADING}</PageHeading>
      <div className="w-full">
        <EmptyState
          className="py-16"
          description={`${reason}Showing the data stored on this device, which doesn't include this branch.`}
          icon={GitBranchIcon}
          title="This branch is in your workspace"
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
