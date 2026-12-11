"use client";

import { GitHubConnectReturnStatus } from "@repo/api/src/types/github-status";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { cn } from "@repo/design-system/lib/utils";

export const GitHubConnectReturnVariant = {
  List: "list",
  Detail: "detail",
} as const;
export type GitHubConnectReturnVariant =
  (typeof GitHubConnectReturnVariant)[keyof typeof GitHubConnectReturnVariant];

type NoticeContent = {
  variant: "success" | "error";
  message: string;
  polite?: boolean;
};

const NOTICE_CONTENT: Record<GitHubConnectReturnStatus, NoticeContent> = {
  [GitHubConnectReturnStatus.Connected]: {
    variant: "success",
    message: "GitHub is connected. Branch data is refreshing.",
    polite: true,
  },
  [GitHubConnectReturnStatus.Error]: {
    variant: "error",
    message: "GitHub did not connect. Local branch data is still available.",
  },
};

const VARIANT_CLASS_NAME: Record<GitHubConnectReturnVariant, string> = {
  [GitHubConnectReturnVariant.List]: "",
  [GitHubConnectReturnVariant.Detail]:
    "rounded-none border-x-0 border-t-0 px-4",
};

function isNoticeStatus(
  status: string | null
): status is GitHubConnectReturnStatus {
  return (
    status === GitHubConnectReturnStatus.Connected ||
    status === GitHubConnectReturnStatus.Error
  );
}

export function GitHubConnectReturnNotice({
  status,
  variant = GitHubConnectReturnVariant.List,
}: {
  status: string | null;
  variant?: GitHubConnectReturnVariant;
}) {
  if (!isNoticeStatus(status)) {
    return null;
  }
  const content = NOTICE_CONTENT[status];
  const politeProps = content.polite
    ? { role: "status" as const, "aria-live": "polite" as const }
    : {};
  return (
    <Alert
      className={cn(VARIANT_CLASS_NAME[variant])}
      variant={content.variant}
      {...politeProps}
    >
      <AlertDescription>{content.message}</AlertDescription>
    </Alert>
  );
}
