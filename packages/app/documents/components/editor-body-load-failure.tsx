"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { ClockAlertIcon } from "lucide-react";

export const EDITOR_LOAD_TIMEOUT_TITLE = "The editor took too long to load";
const EDITOR_LOAD_TIMEOUT_DESCRIPTION = "We stopped waiting for a response.";

type EditorBodyLoadFailureProps = {
  onRetry?: () => void;
};

export function EditorBodyLoadFailure({
  onRetry,
}: Readonly<EditorBodyLoadFailureProps>) {
  return (
    <div role="alert">
      <EmptyState
        action={
          onRetry ? (
            <Button onClick={onRetry} size="sm" type="button" variant="outline">
              Try again
            </Button>
          ) : undefined
        }
        description={EDITOR_LOAD_TIMEOUT_DESCRIPTION}
        icon={ClockAlertIcon}
        title={EDITOR_LOAD_TIMEOUT_TITLE}
      />
    </div>
  );
}
