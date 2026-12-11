"use client";

import { RouteErrorFallback } from "@repo/app/shared/components/route-error-fallback";
import { useEffect } from "react";
import { RumErrorSource } from "@/lib/datadog-rum/error-source";
import { reportNextjsError } from "@/lib/datadog-rum/report-error";
import { toReportableError } from "@/lib/datadog-rum/thrown-value";

type ErrorProperties = {
  readonly error: unknown;
  readonly reset: () => void;
};

export default function AppError({ error, reset }: ErrorProperties) {
  useEffect(() => {
    const reportable = toReportableError(error);
    reportNextjsError(reportable, {
      digest: reportable.digest,
      source: RumErrorSource.NextjsErrorBoundary,
    });
  }, [error]);

  return <RouteErrorFallback onRetry={reset} />;
}
