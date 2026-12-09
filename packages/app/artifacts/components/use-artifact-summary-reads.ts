"use client";

import type { DocumentCostWindow } from "@repo/api/src/types/document-costs";
import { useDocumentsCosts } from "@repo/app/documents/hooks/use-documents-costs";
import { useDocumentsSummary } from "@repo/app/documents/hooks/use-documents-summary";
import {
  type ArtifactSummaryScope,
  artifactCostScope,
} from "./artifact-summary-scope";

export function useArtifactSummaryReads({
  scope,
  window,
  summaryEnabled,
  costsEnabled,
}: {
  scope: ArtifactSummaryScope;
  window: DocumentCostWindow;
  summaryEnabled: boolean;
  costsEnabled: boolean;
}) {
  const costScope = artifactCostScope(scope);
  const summary = useDocumentsSummary(scope.params, {
    enabled: summaryEnabled,
  });
  const costs = useDocumentsCosts(
    window,
    { enabled: costsEnabled && costScope !== undefined },
    costScope
  );
  return { scope, summary, costs };
}
