"use client";

import { buttonVariants } from "@repo/design-system/components/ui/button";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { SearchX } from "lucide-react";

export function PageNotFound() {
  const buildOrgPath = useOrgPath();

  return (
    <div className="flex h-full flex-col items-center justify-center p-6">
      <EmptyState
        action={
          <Link className={buttonVariants()} href={buildOrgPath("/dashboard")}>
            Back to dashboard
          </Link>
        }
        description="This page isn't available."
        icon={SearchX}
        title="Page not found"
        titleAs="h1"
      />
    </div>
  );
}
