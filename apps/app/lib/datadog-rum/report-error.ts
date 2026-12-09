"use client";

import { addNextjsError } from "@datadog/browser-rum-nextjs";
import type { RumErrorSource } from "@/lib/datadog-rum/error-source";

export type DatadogRumErrorContext = {
  digest?: string;
  routeTemplate?: string;
  source: RumErrorSource;
};

type ErrorWithDatadogContext = Error & {
  dd_context?: DatadogRumErrorContext;
  digest?: string;
};

const NEXTJS_CONTROL_FLOW_DIGEST_PREFIXES = [
  "NEXT_HTTP_ERROR_FALLBACK;",
  "NEXT_REDIRECT",
] as const;

function isNextjsControlFlowDigest(digest: string | undefined): boolean {
  if (!digest) {
    return false;
  }
  return NEXTJS_CONTROL_FLOW_DIGEST_PREFIXES.some((prefix) =>
    digest.startsWith(prefix)
  );
}

export function reportNextjsError(
  error: Error & { digest?: string },
  context: DatadogRumErrorContext
): void {
  if (isNextjsControlFlowDigest(error.digest)) {
    return;
  }

  const errorWithContext: ErrorWithDatadogContext = new Error(error.message);
  errorWithContext.name = error.name;
  errorWithContext.stack = error.stack;
  errorWithContext.digest = error.digest;
  errorWithContext.dd_context = sanitizeContext(error, context);
  addNextjsError(errorWithContext);
}

export function sanitizeContext(
  error: Error & { digest?: string },
  context: DatadogRumErrorContext
): DatadogRumErrorContext {
  return {
    ...(context.digest || error.digest
      ? { digest: context.digest ?? error.digest }
      : {}),
    ...(context.routeTemplate ? { routeTemplate: context.routeTemplate } : {}),
    source: context.source,
  };
}
