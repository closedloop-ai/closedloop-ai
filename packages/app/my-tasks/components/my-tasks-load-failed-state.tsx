"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { TriangleAlertIcon } from "lucide-react";

type MyTasksLoadFailedStateProps = {
  onRetry: () => void;
};

export function MyTasksLoadFailedState({
  onRetry,
}: Readonly<MyTasksLoadFailedStateProps>) {
  return (
    <div className="flex min-h-0 flex-1 flex-col p-4">
      <EmptyState
        action={
          <Button onClick={onRetry} variant="outline">
            Try again
          </Button>
        }
        description="We couldn't load your artifacts. Check your connection and try again."
        icon={TriangleAlertIcon}
        title="Couldn't load your artifacts"
      />
    </div>
  );
}
