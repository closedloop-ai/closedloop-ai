"use client";

import {
  Button,
  buttonVariants,
} from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { TriangleAlertIcon } from "lucide-react";

export function FeatureFlagUnavailable() {
  const buildOrgPath = useOrgPath();

  return (
    <div
      className="flex h-full flex-col items-center justify-center p-6"
      role="alert"
    >
      <EmptyState
        action={
          <div className="flex items-center gap-2">
            <Button
              onClick={() => {
                globalThis.location.reload();
              }}
              type="button"
            >
              Try again
            </Button>
            <Link
              className={buttonVariants({ variant: "ghost" })}
              href={buildOrgPath("/dashboard")}
            >
              Back to dashboard
            </Link>
          </div>
        }
        description="Something went wrong on our end. This is usually temporary."
        icon={TriangleAlertIcon}
        title="Couldn't load this page"
      />
    </div>
  );
}
