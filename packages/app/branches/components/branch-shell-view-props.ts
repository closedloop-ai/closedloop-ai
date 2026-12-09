import type { BranchPageDetail } from "@repo/api/src/types/branch";
import type { GitHubConnectTarget } from "@repo/app/github/lib/github-connect-target";
import type { ReactNode, RefObject } from "react";
import type { BranchesQueryIdentity } from "../hooks/use-branches";
import type { BranchBackLabel } from "../lib/branch-back-href";
import type { BranchDetailErrorKind } from "../lib/branch-detail-error";
import type { BranchRefreshState } from "./branch-refresh-status";

export type BranchShellViewProps = {
  branchId: string;
  detail?: BranchPageDetail;
  isLoading: boolean;
  isError: boolean;
  errorKind?: BranchDetailErrorKind;
  refreshState?: BranchRefreshState;
  queryIdentity?: BranchesQueryIdentity;
  backHref: string;
  backLabel?: BranchBackLabel;
  getSessionHref?: (sessionId: string) => string;
  getArtifactHref?: (slug: string) => string | null;
  selectedThreadId?: string | null;
  commentsControl?: BranchCommentsControl;
  githubConnect?: BranchGitHubConnectTarget;
  onRefreshDetails?: () => unknown;
};

export type BranchGitHubConnectTarget = GitHubConnectTarget & {
  pending?: boolean;
  feedback?: ReactNode;
};

export type BranchCommentsControl = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  toggleRef: RefObject<HTMLButtonElement | null>;
};
