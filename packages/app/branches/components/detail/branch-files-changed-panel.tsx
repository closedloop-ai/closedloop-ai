"use client";

import type { BranchPageDetail } from "@repo/api/src/types/branch";
import {
  type BranchSelectedPullRequestFile,
  BranchSelectedPullRequestFileCompleteness,
  type BranchSelectedPullRequestFiles,
  type BranchSelectedPullRequestFilesResponse,
  BranchSelectedPullRequestGrossTotalAvailability,
  BranchSelectedPullRequestReadAvailability,
} from "@repo/api/src/types/branch-selected-pull-request-files";
import { GitHubConnectAction } from "@repo/app/github/lib/github-connect-action";
import { GITHUB_CONNECT_COPY } from "@repo/app/github/lib/github-connect-copy";
import { DetailLoadingSkeleton } from "@repo/app/shared/components/detail-state-shell";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { Button } from "@repo/design-system/components/ui/button";
import { Chip } from "@repo/design-system/components/ui/chip";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import { Link } from "@repo/navigation/link";
import { FileIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { z } from "zod";
import { useBranchSelectedPullRequestDiff } from "../../hooks/use-branch-selected-pull-request-files";
import type { BranchesQueryIdentity } from "../../hooks/use-branches";
import {
  BranchFilesRecoveryAction,
  branchFilesRecovery,
} from "../../lib/branch-files-recovery";
import { BRANCH_FILES_LOADING_LABEL } from "../../lib/branches-list-loading-labels";
import type { BranchGitHubConnectTarget } from "../branch-shell-view-props";
import { BranchFileDiffViewer } from "../diff/branch-file-diff-viewer";

export type BranchFilesChangedPanelProps = {
  branchId?: string;
  detail: BranchPageDetail;
  filesError?: boolean;
  filesLoading?: boolean;
  filesResponse?: BranchSelectedPullRequestFilesResponse;
  filesUpdatedAt?: number;
  githubConnect?: BranchGitHubConnectTarget;
  onRefreshDetails?: () => unknown;
  onRetry?: () => unknown;
  queryIdentity?: BranchesQueryIdentity;
};

export function BranchFilesChangedPanel({
  branchId,
  detail,
  filesError = false,
  filesLoading = false,
  filesResponse,
  filesUpdatedAt,
  githubConnect,
  onRefreshDetails,
  onRetry,
  queryIdentity,
}: BranchFilesChangedPanelProps) {
  const selected = detail.selectedPullRequest;

  return (
    <section aria-labelledby="selected-pr-files-title">
      <div className="bq-sec-head">
        <span className="bq-sec-title" id="selected-pr-files-title">
          Files changed
        </span>
        {filesResponse?.status ===
        BranchSelectedPullRequestReadAvailability.Available ? (
          <FilesSummary value={filesResponse.value} />
        ) : null}
        {selected ? (
          <Chip className="ml-auto" size="sm" variant="info">
            GitHub
          </Chip>
        ) : null}
      </div>
      <FilesBody
        branchId={branchId ?? detail.id}
        detail={detail}
        filesUpdatedAt={filesUpdatedAt}
        githubConnect={githubConnect}
        isError={filesError}
        isLoading={filesLoading}
        onRefreshDetails={onRefreshDetails}
        onRetry={onRetry}
        queryIdentity={queryIdentity}
        response={filesResponse}
      />
    </section>
  );
}

function FilesBody({
  branchId,
  detail,
  isError,
  isLoading,
  filesUpdatedAt,
  githubConnect,
  onRefreshDetails,
  onRetry,
  queryIdentity,
  response,
}: {
  branchId: string;
  detail: BranchPageDetail;
  isError: boolean;
  isLoading: boolean;
  filesUpdatedAt?: number;
  githubConnect?: BranchGitHubConnectTarget;
  onRefreshDetails?: () => unknown;
  onRetry?: () => unknown;
  queryIdentity?: BranchesQueryIdentity;
  response: BranchSelectedPullRequestFilesResponse | undefined;
}) {
  const selected = detail.selectedPullRequest;
  if (selected === null && detail.prNumber == null) {
    return (
      <p className="py-1 text-muted-foreground text-xs">
        {BRANCH_FILES_NO_PULL_REQUEST}
      </p>
    );
  }
  if (selected == null) {
    return (
      <p className="py-1 text-muted-foreground text-xs">
        {BRANCH_FILES_EVIDENCE_UNAVAILABLE}
      </p>
    );
  }
  if (isLoading) {
    return (
      <DetailLoadingSkeleton
        className="mt-2"
        label={BRANCH_FILES_LOADING_LABEL}
      >
        <div className="bq-files">
          {FILE_ROW_PLACEHOLDER_WIDTHS.map((width) => (
            <div className="bq-file" key={width}>
              <Skeleton className="size-3.5 shrink-0" />
              <Skeleton className={`h-3 ${width}`} />
              <Skeleton className="ml-auto h-3 w-14 shrink-0" />
            </div>
          ))}
        </div>
      </DetailLoadingSkeleton>
    );
  }
  if (
    isError ||
    !response ||
    response.status === BranchSelectedPullRequestReadAvailability.Unavailable
  ) {
    const unavailable =
      !isError &&
      response?.status === BranchSelectedPullRequestReadAvailability.Unavailable
        ? response
        : undefined;
    return (
      <UnavailableFiles
        githubConnect={githubConnect}
        key={`${selected.id}:${unavailable?.source}:${unavailable?.reason}:${unavailable?.retryAfterSeconds}:${filesUpdatedAt}`}
        onRefreshDetails={onRefreshDetails}
        onRetry={onRetry}
        pullRequestNumber={selected.number}
        pullRequestUrl={selected.url}
        response={unavailable}
        responseReceivedAt={filesUpdatedAt}
      />
    );
  }
  if (response.value.files.length === 0) {
    const isCompleteKnownEmpty =
      response.value.coverage.completeness ===
        BranchSelectedPullRequestFileCompleteness.Complete &&
      response.value.counts.expected === 0 &&
      response.value.counts.loaded === 0;
    if (!isCompleteKnownEmpty) {
      return (
        <div className="py-1">
          <p className="text-muted-foreground text-xs">
            No verified file rows are available.
          </p>
          <FilesCoverageNote value={response.value} />
        </div>
      );
    }
    return (
      <p className="py-1 text-muted-foreground text-xs">
        This pull request has no changed files.
      </p>
    );
  }
  return (
    <div>
      <FilesCoverageNote value={response.value} />
      <div className="bq-files">
        {response.value.files.map((file) => (
          <FileRow
            branchId={branchId}
            file={file}
            files={response.value}
            key={file.path}
            queryIdentity={queryIdentity}
          />
        ))}
      </div>
    </div>
  );
}

function FileRow({
  branchId,
  file,
  files,
  queryIdentity,
}: {
  branchId: string;
  file: BranchSelectedPullRequestFile;
  files: BranchSelectedPullRequestFiles;
  queryIdentity?: BranchesQueryIdentity;
}) {
  const [open, setOpen] = useState(false);
  const diffId = useId();
  const diffQuery = useBranchSelectedPullRequestDiff(
    {
      branchId,
      repositoryFullName: files.identity.repositoryFullName,
      pullRequestNumber: files.identity.number,
      path: file.path,
      baseSha: files.revision.baseSha,
      headSha: files.revision.headSha,
    },
    { enabled: open },
    queryIdentity
  );
  const diff =
    diffQuery.data?.status ===
    BranchSelectedPullRequestReadAvailability.Available
      ? diffQuery.data.value.diff
      : undefined;
  const diffError =
    diffQuery.isError ||
    diffQuery.data?.status ===
      BranchSelectedPullRequestReadAvailability.Unavailable
      ? (diffQuery.error ?? new Error("Selected pull request diff unavailable"))
      : null;

  return (
    <div>
      <button
        aria-controls={diffId}
        aria-expanded={open}
        className="bq-file bq-file-button"
        onClick={() => setOpen((value) => !value)}
        type="button"
      >
        <FileIcon aria-hidden className="bq-file-ic size-3.5" />
        <span className="bq-file-path font-mono">{file.path}</span>
        <span className="shrink-0 pl-2 font-mono text-xs tabular-nums">
          <b className="bq-add">
            {file.additions === null ? "—" : `+${formatNumber(file.additions)}`}
          </b>{" "}
          <b className="bq-del">
            {file.deletions === null ? "—" : `−${formatNumber(file.deletions)}`}
          </b>
        </span>
      </button>
      {open ? (
        <div id={diffId}>
          <BranchFileDiffViewer
            diffData={diff}
            diffError={diffError}
            isDiffLoading={diffQuery.isLoading}
          />
        </div>
      ) : null}
    </div>
  );
}

function FilesSummary({ value }: { value: BranchSelectedPullRequestFiles }) {
  const incomplete =
    value.coverage.completeness ===
    BranchSelectedPullRequestFileCompleteness.Incomplete;
  const additions = formatGrossTotal(value.grossTotals.additions, incomplete);
  const deletions = formatGrossTotal(value.grossTotals.deletions, incomplete);
  return (
    <span className="bq-sec-count flex items-center gap-2 tabular-nums">
      {fileCountLabel(value)}
      {additions || deletions ? (
        <span className="font-mono">
          {additions ? <b className="bq-add">+{additions}</b> : null}{" "}
          {deletions ? <b className="bq-del">−{deletions}</b> : null}
        </span>
      ) : null}
    </span>
  );
}

function fileCountLabel(value: BranchSelectedPullRequestFiles): string {
  if (
    value.coverage.completeness ===
    BranchSelectedPullRequestFileCompleteness.Incomplete
  ) {
    return value.counts.expected === null
      ? `${formatNumber(value.counts.loaded)} ${fileNoun(value.counts.loaded)} shown*`
      : `${formatNumber(value.counts.loaded)} of ${formatNumber(value.counts.expected)} ${fileNoun(value.counts.expected)} shown*`;
  }
  if (
    value.coverage.completeness ===
    BranchSelectedPullRequestFileCompleteness.Unavailable
  ) {
    return `${formatNumber(value.counts.loaded)} verified ${fileNoun(value.counts.loaded)}`;
  }
  return `${formatNumber(value.counts.loaded)} ${fileNoun(value.counts.loaded)}`;
}

function FilesCoverageNote({
  value,
}: {
  value: BranchSelectedPullRequestFiles;
}) {
  if (
    value.coverage.completeness ===
    BranchSelectedPullRequestFileCompleteness.Complete
  ) {
    return null;
  }
  if (
    value.coverage.completeness ===
    BranchSelectedPullRequestFileCompleteness.Incomplete
  ) {
    return (
      <p className="pb-2 text-muted-foreground text-xs">
        * The file list and totals include only the verified rows shown here.
      </p>
    );
  }
  return (
    <p className="pb-2 text-muted-foreground text-xs">
      File completeness and totals are unavailable. Verified file rows are still
      shown.
    </p>
  );
}

function formatGrossTotal(
  total: BranchSelectedPullRequestFiles["grossTotals"]["additions"],
  incomplete: boolean
): string | null {
  if (
    total.availability ===
    BranchSelectedPullRequestGrossTotalAvailability.Unavailable
  ) {
    return null;
  }
  return `${formatNumber(total.value)}${incomplete ? "*" : ""}`;
}

function fileNoun(count: number): "file" | "files" {
  return count === 1 ? "file" : "files";
}

function UnavailableFiles({
  githubConnect,
  onRefreshDetails,
  onRetry,
  pullRequestNumber,
  pullRequestUrl,
  response,
  responseReceivedAt,
}: {
  githubConnect?: BranchGitHubConnectTarget;
  onRefreshDetails?: () => unknown;
  onRetry?: () => unknown;
  pullRequestNumber: number;
  pullRequestUrl: string | null;
  response:
    | Extract<
        BranchSelectedPullRequestFilesResponse,
        { status: typeof BranchSelectedPullRequestReadAvailability.Unavailable }
      >
    | undefined;
  responseReceivedAt?: number;
}) {
  const recovery = branchFilesRecovery(response, pullRequestNumber);
  const delay = retryDelaySchema.safeParse(response?.retryAfterSeconds);
  const retryAfterSeconds = delay.success ? delay.data : 0;
  const [deadline] = useState(
    () =>
      (responseReceivedAt && responseReceivedAt > 0
        ? responseReceivedAt
        : Date.now()) +
      retryAfterSeconds * 1000
  );
  const [now, setNow] = useState(Date.now);
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  const backingOff = remaining > 0;
  useEffect(() => {
    if (!backingOff) {
      return;
    }
    const timer = globalThis.setInterval(() => {
      setNow(Date.now());
    }, 1000);
    return () => globalThis.clearInterval(timer);
  }, [backingOff]);

  async function run(action: () => unknown) {
    if (running.current) {
      return;
    }
    running.current = true;
    setPending(true);
    try {
      await action();
    } catch {
    } finally {
      running.current = false;
      setPending(false);
    }
  }

  let action: ReactNode = null;
  if (recovery.action === BranchFilesRecoveryAction.Retry && onRetry) {
    action = (
      <Button
        disabled={pending || remaining > 0}
        onClick={() => run(onRetry)}
        size="sm"
        type="button"
        variant="outline"
      >
        Retry
      </Button>
    );
  } else if (
    recovery.action === BranchFilesRecoveryAction.Refresh &&
    onRefreshDetails
  ) {
    action = (
      <Button
        disabled={pending}
        onClick={() => run(onRefreshDetails)}
        size="sm"
        type="button"
        variant="outline"
      >
        Refresh branch details
      </Button>
    );
  } else if (
    recovery.action === BranchFilesRecoveryAction.OpenPullRequest &&
    pullRequestUrl
  ) {
    action = (
      <Button asChild size="sm" variant="outline">
        <a href={pullRequestUrl} rel="noreferrer" target="_blank">
          Open pull request
        </a>
      </Button>
    );
  } else if (
    githubConnect &&
    (recovery.action === BranchFilesRecoveryAction.Connect ||
      recovery.action === BranchFilesRecoveryAction.Reconnect)
  ) {
    const connectAction =
      recovery.action === BranchFilesRecoveryAction.Connect
        ? GitHubConnectAction.Connect
        : GitHubConnectAction.Reconnect;
    const label = GITHUB_CONNECT_COPY[connectAction].ctaLabel;
    action = githubConnect.href ? (
      <Button asChild size="sm" variant="outline">
        <Link href={githubConnect.href} prefetch={false}>
          {label}
        </Link>
      </Button>
    ) : (
      <Button
        disabled={pending || githubConnect.pending}
        onClick={() => githubConnect.onConnect && run(githubConnect.onConnect)}
        size="sm"
        type="button"
        variant="outline"
      >
        {label}
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-1">
      <div className="text-muted-foreground text-xs">
        <p>{recovery.message}</p>
        {recovery.action === BranchFilesRecoveryAction.Connect ||
        recovery.action === BranchFilesRecoveryAction.Reconnect
          ? githubConnect?.feedback
          : null}
        {remaining > 0 &&
        recovery.action === BranchFilesRecoveryAction.Retry ? (
          <p>Try again in {remaining} seconds.</p>
        ) : null}
      </div>
      {action}
    </div>
  );
}

const retryDelaySchema = z
  .number()
  .nonnegative()
  .max(Number.MAX_SAFE_INTEGER / 1000);

const FILE_ROW_PLACEHOLDER_WIDTHS = ["w-2/3", "w-1/2", "w-3/5", "w-2/5"];

export const BRANCH_FILES_NO_PULL_REQUEST =
  "Changed files appear here once a pull request is opened on this branch.";

export const BRANCH_FILES_EVIDENCE_UNAVAILABLE =
  "File evidence isn't available yet.";
