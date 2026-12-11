"use client";

import type { BrowserSessionPageCoverage } from "../../../../devices/lib/browser-session-display";
import { BrowserSessionPageCompleteness } from "../../../../devices/lib/browser-session-display";

export function BrowserSessionPageCoverageNote({
  coverage,
}: Readonly<{ coverage: BrowserSessionPageCoverage }>) {
  return (
    <p
      className="text-muted-foreground text-xs"
      data-browser-session-page={coverage.completeness}
    >
      {describeCoverage(coverage)}
    </p>
  );
}

function describeCoverage(coverage: BrowserSessionPageCoverage): string {
  if (coverage.completeness === BrowserSessionPageCompleteness.Complete) {
    return `Showing all ${coverage.shownCount} active sessions.`;
  }
  if (coverage.completeness === BrowserSessionPageCompleteness.Truncated) {
    return `Showing ${coverage.shownCount} of ${coverage.totalCount ?? coverage.shownCount} active sessions.`;
  }
  return `Showing ${coverage.shownCount} active sessions. We couldn't confirm whether that is all of them.`;
}
