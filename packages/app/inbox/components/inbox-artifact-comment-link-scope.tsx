"use client";

import type { ArtifactType } from "@repo/api/src/types/artifact";
import { useOrgPath } from "@repo/navigation/use-org-path";
import type { ReactNode } from "react";
import { CommentLinkPathProvider } from "../../shared/components/comments/comment-link-path";
import { useInboxArtifactRoute } from "../hooks/use-inbox-artifact-route";

export function InboxArtifactCommentLinkScope({
  artifactId,
  artifactType,
  children,
}: Readonly<{
  artifactId: string;
  artifactType: ArtifactType;
  children: ReactNode;
}>) {
  const route = useInboxArtifactRoute(artifactId, artifactType);
  const orgPath = useOrgPath();
  return (
    <CommentLinkPathProvider path={route ? orgPath(route) : null}>
      {children}
    </CommentLinkPathProvider>
  );
}
