"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { Link } from "@repo/navigation/link";
import type { MouseEvent, ReactNode } from "react";
import { isModifiedClick } from "../../../shared/lib/modified-click";

export function SessionsRecoveryAction({
  href,
  onClearFilters,
}: {
  href: string;
  onClearFilters: () => void;
}): ReactNode {
  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (isModifiedClick(event)) {
      return;
    }
    onClearFilters();
  };

  return (
    <Button asChild size="sm">
      <Link href={href} onClick={handleClick} replace>
        Clear filters and reload
      </Link>
    </Button>
  );
}
