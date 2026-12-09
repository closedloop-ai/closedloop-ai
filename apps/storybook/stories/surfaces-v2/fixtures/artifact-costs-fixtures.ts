import type { DocumentCostsResponse } from "@repo/api/src/types/document-costs";

/**
 * A `POST /documents/costs` body for a list whose every artifact is measured
 * (the ISS-12598 server shape), so the Documents and Issues summary cards show
 * their cost figures rather than a failed read.
 */
export function measuredCosts(documentCount: number): DocumentCostsResponse {
  return {
    artifacts: [],
    coverage: {
      documentCount,
      measuredDocumentCount: documentCount,
      unknownDocumentCount: 0,
    },
    medianEstimatedCost: 1.25,
    totalEstimatedCost: 4.5,
  };
}
