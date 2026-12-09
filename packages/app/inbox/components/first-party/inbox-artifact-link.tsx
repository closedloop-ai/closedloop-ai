"use client";

import type { ArtifactType } from "@repo/api/src/types/artifact";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import type { ReactNode } from "react";
import {
  type NavReferrerSurface,
  withNavReferrer,
} from "../../../shared/lib/nav-referrer";
import { useInboxArtifactRoute } from "../../hooks/use-inbox-artifact-route";

export function InboxArtifactLink({
  id,
  type,
  referrer,
  className,
  linkClassName,
  children,
}: {
  id: string;
  type: ArtifactType;
  referrer: NavReferrerSurface | null;
  className?: string;
  linkClassName?: string;
  children: ReactNode;
}) {
  const buildOrgPath = useOrgPath();
  const route = useInboxArtifactRoute(id, type);
  if (!route) {
    return <span className={className}>{children}</span>;
  }
  return (
    <Link
      className={cn(className, linkClassName)}
      href={
        referrer
          ? withNavReferrer(buildOrgPath(route), referrer)
          : buildOrgPath(route)
      }
    >
      {children}
    </Link>
  );
}
