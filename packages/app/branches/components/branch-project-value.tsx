"use client";

import type { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import {
  ArtifactProjectPresentation,
  ArtifactProjectValue,
} from "@repo/app/projects/components/artifact-project-value";
import { useMemo } from "react";
import { useBranchesInjectedQueryClient } from "../data-source/provider";

export function BranchProjectValue({
  artifactId,
  projectId,
  projectName,
  presentation = ArtifactProjectPresentation.Details,
  readOnly = false,
  surface,
}: Readonly<{
  artifactId: string | null;
  projectId: string | null;
  projectName: string | null;
  presentation?: ArtifactProjectPresentation;
  readOnly?: boolean;
  surface?: ArtifactStatusEditSurface;
}>) {
  const injectedQueryClient = useBranchesInjectedQueryClient();
  const extraQueryClients = useMemo(
    () => (injectedQueryClient ? [injectedQueryClient] : []),
    [injectedQueryClient]
  );
  return (
    <ArtifactProjectValue
      artifactId={artifactId}
      clearable
      extraQueryClients={extraQueryClients}
      presentation={presentation}
      projectId={projectId}
      projectName={projectName}
      readOnly={readOnly}
      surface={surface}
    />
  );
}
