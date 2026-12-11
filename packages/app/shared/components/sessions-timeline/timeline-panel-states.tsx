"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import {
  CircleAlertIcon,
  ListTreeIcon,
  LockIcon,
  RefreshCwIcon,
} from "lucide-react";

export type SessionsTimelinePanelState =
  | "ready"
  | "loading"
  | "empty"
  | "error"
  | "permission";

export const BRANCH_SESSIONS_EMPTY_TITLE = "No sessions on this branch yet";
export const BRANCH_SESSIONS_EMPTY_DESCRIPTION =
  "Sessions appear here once an agent works this branch. There's nothing to show yet.";

export type SessionsTimelineStateContent = {
  description: string;
  title: string;
};

export type SessionsTimelineStateContentMap = Readonly<{
  error?: SessionsTimelineStateContent;
  permission?: SessionsTimelineStateContent;
}>;

export type SessionsTimelinePanelStateProps = {
  state?: SessionsTimelinePanelState;
  stateContent?: SessionsTimelineStateContentMap;
};

export function SessionsTimelinePanelStateView({
  content,
  onRetry,
  state,
}: {
  content?: SessionsTimelineStateContent;
  onRetry?: () => void;
  state: Exclude<SessionsTimelinePanelState, "ready" | "loading">;
}) {
  const title = content?.title?.trim() ? content.title : undefined;
  const description = content?.description?.trim()
    ? content.description
    : undefined;
  const retry = onRetry ? (
    <Button className="mt-2" onClick={onRetry} size="sm" variant="outline">
      <RefreshCwIcon aria-hidden="true" />
      Retry
    </Button>
  ) : null;

  if (state === "error") {
    return (
      <div
        className="flex flex-1 items-center justify-center p-8"
        data-branch-sessions-state={state}
      >
        {title ? (
          <Alert className="max-w-md" variant="error">
            <CircleAlertIcon aria-hidden="true" />
            <AlertTitle>{title}</AlertTitle>
            <AlertDescription>
              {description ? <p>{description}</p> : null}
              {retry}
            </AlertDescription>
          </Alert>
        ) : (
          <div className="flex flex-col items-center">
            <CircleAlertIcon
              aria-hidden="true"
              className="size-6 text-muted-foreground"
            />
            {retry}
          </div>
        )}
      </div>
    );
  }

  const permission = state === "permission";
  if (permission && !title) {
    return (
      <div
        className="flex flex-1 items-center justify-center p-8"
        data-branch-sessions-state={state}
      >
        <LockIcon aria-hidden="true" className="size-6 text-muted-foreground" />
      </div>
    );
  }
  return (
    <div
      className="flex flex-1 items-center justify-center"
      data-branch-sessions-state={state}
    >
      <EmptyState
        description={
          permission ? description : BRANCH_SESSIONS_EMPTY_DESCRIPTION
        }
        icon={permission ? LockIcon : ListTreeIcon}
        size="compact"
        title={permission && title ? title : BRANCH_SESSIONS_EMPTY_TITLE}
      />
    </div>
  );
}
