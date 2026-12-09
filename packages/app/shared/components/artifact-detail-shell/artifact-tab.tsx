"use client";

import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import {
  CircleAlertIcon,
  FileTextIcon,
  LoaderCircleIcon,
  LockIcon,
  type LucideIcon,
} from "lucide-react";
import { type ReactNode, type Ref, useState } from "react";
import { ArtifactDetailLoadingBody } from "./artifact-detail-loading-body";

export type ArtifactTabState =
  | "ready"
  | "loading"
  | "empty"
  | "error"
  | "permission";

export type ArtifactTabAction = {
  icon?: LucideIcon;
  label: string;
  onSelect: () => void;
  variant?: "primary" | "secondary";
};

export type ArtifactTabStateContent = {
  action?: ArtifactTabAction;
  description?: string;
  icon?: LucideIcon;
  title?: string;
};

export type ArtifactTabFrame = "framed" | "flush";

type ArtifactTabStateDefaults = {
  description: string;
  icon: LucideIcon;
  title: string;
};

export const ARTIFACT_LOADING_TITLE = "Loading artifact";

const DEFAULT_STATE_CONTENT: Readonly<
  Record<
    Exclude<ArtifactTabState, "ready" | "permission">,
    ArtifactTabStateDefaults
  >
> = {
  loading: {
    description: "Preparing the artifact viewer and its latest content.",
    icon: LoaderCircleIcon,
    title: ARTIFACT_LOADING_TITLE,
  },
  empty: {
    description: "This artifact does not have any content to display yet.",
    icon: FileTextIcon,
    title: "Nothing to show yet",
  },
  error: {
    description: "The artifact could not be loaded. Try again in a moment.",
    icon: CircleAlertIcon,
    title: "Unable to load artifact",
  },
};

type ArtifactTabPermissionContent = ArtifactTabStateContent & {
  description: string;
  title: string;
};

type ArtifactTabStateContentMap = Readonly<{
  empty?: ArtifactTabStateContent;
  error?: ArtifactTabStateContent;
  loading?: Omit<ArtifactTabStateContent, "action">;
  permission?: ArtifactTabPermissionContent;
}>;

type ArtifactTabBaseProps = {
  canvas: ReactNode;
  label?: string;
  state?: ArtifactTabState;
  stateContent?: ArtifactTabStateContentMap;
};

type ArtifactTabFramedProps = ArtifactTabBaseProps & {
  frame?: "framed";
  scrollRef?: Ref<HTMLElement>;
};

type ArtifactTabFlushProps = ArtifactTabBaseProps & {
  frame: "flush";
  scrollRef?: never;
};

export type ArtifactTabProps = ArtifactTabFramedProps | ArtifactTabFlushProps;

export function ArtifactTab({
  canvas,
  frame = "framed",
  label = "Artifact viewer and editor canvas",
  scrollRef,
  state = "ready",
  stateContent,
}: ArtifactTabProps) {
  const [canvasMounted, setCanvasMounted] = useState(state === "ready");
  const refreshing = state === "loading" && canvasMounted;
  const showsCanvas = state === "ready" || refreshing;
  if (showsCanvas !== canvasMounted) {
    setCanvasMounted(showsCanvas);
  }
  const body = showsCanvas ? (
    canvas
  ) : (
    <ArtifactTabStateBody content={stateContent?.[state]} state={state} />
  );

  if (frame === "flush") {
    return (
      <section
        aria-busy={refreshing || undefined}
        aria-label={label}
        className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background"
        data-artifact-canvas-state={state}
        data-artifact-frame="flush"
      >
        {body}
      </section>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-muted/30 p-4">
      <section
        aria-busy={refreshing || undefined}
        aria-label={label}
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden rounded-lg border bg-background shadow-sm"
        data-artifact-canvas-state={state}
        data-artifact-frame="framed"
        ref={scrollRef}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the tab owns this scroll container, so it must be reachable by keyboard even when the canvas has nothing focusable (WCAG 2.1.1; axe scrollable-region-focusable).
        tabIndex={0}
      >
        {body}
      </section>
    </div>
  );
}

function ArtifactTabStateBody({
  content,
  state,
}: {
  content: ArtifactTabStateContent | undefined;
  state: Exclude<ArtifactTabState, "ready">;
}) {
  const defaults =
    state === "permission" ? undefined : DEFAULT_STATE_CONTENT[state];
  const title = content?.title ?? defaults?.title;
  const description = content?.description ?? defaults?.description;
  const StateIcon = content?.icon ?? defaults?.icon ?? LockIcon;
  const action = content?.action;

  if (state === "loading") {
    return (
      <div className="list-loading-shimmer px-5 pt-4 pb-6">
        <div aria-live="polite" className="sr-only" role="status">
          <h2>{title}</h2>
          <p>{description}</p>
        </div>
        <ArtifactDetailLoadingBody />
      </div>
    );
  }

  if (state === "error") {
    return (
      <div className="flex flex-1 items-center justify-center p-8">
        <Alert className="max-w-md" variant="error">
          <StateIcon aria-hidden="true" />
          <AlertTitle>{title}</AlertTitle>
          <AlertDescription>
            <p>{description}</p>
            {action ? (
              <ArtifactTabActionButton action={action} placement="alert" />
            ) : null}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  return (
    <div className="flex flex-1 items-center justify-center p-8">
      <div className="max-w-sm text-center">
        <StateIcon
          aria-hidden="true"
          className="mx-auto size-6 text-muted-foreground"
        />
        {title ? <h2 className="mt-3 font-medium text-sm">{title}</h2> : null}
        {description ? (
          <p className="mt-1 text-muted-foreground text-sm">{description}</p>
        ) : null}
        {action ? <ArtifactTabActionButton action={action} /> : null}
      </div>
    </div>
  );
}

function ArtifactTabActionButton({
  action,
  placement = "message",
}: {
  action: ArtifactTabAction;
  placement?: "alert" | "message";
}) {
  const ActionIcon = action.icon;
  const inAlert = placement === "alert";
  return (
    <Button
      className={inAlert ? "mt-2" : "mt-4"}
      onClick={action.onSelect}
      size="sm"
      variant={
        inAlert || action.variant === "secondary" ? "outline" : "default"
      }
    >
      {ActionIcon ? <ActionIcon aria-hidden="true" /> : null}
      {action.label}
    </Button>
  );
}
