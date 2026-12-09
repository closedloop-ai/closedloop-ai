"use client";

import {
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@repo/design-system/components/ui/dropdown-menu";
import { DownloadIcon } from "lucide-react";
import { SessionsExportFailure } from "../../hooks/use-sessions-csv-export";

export const SESSIONS_EXPORT_CSV_LABEL = "Export CSV";
export const SESSIONS_EXPORT_CSV_PENDING_LABEL = "Exporting…";
export const SESSIONS_EXPORT_CSV_FAILED_LABEL = "Export failed, try again";
export const SESSIONS_EXPORT_CSV_UNAVAILABLE_LABEL =
  "Export unavailable for this view";

export function SessionsExportMenuItem({
  failure,
  isExporting,
  onExport,
}: {
  failure?: SessionsExportFailure | null;
  isExporting?: boolean;
  onExport: () => void;
}) {
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        disabled={isExporting}
        onSelect={(event) => {
          event.preventDefault();
          onExport();
        }}
      >
        <DownloadIcon />
        {resolveExportLabel(isExporting, failure)}
      </DropdownMenuItem>
    </>
  );
}

function resolveExportLabel(
  isExporting: boolean | undefined,
  failure: SessionsExportFailure | null | undefined
): string {
  if (isExporting) {
    return SESSIONS_EXPORT_CSV_PENDING_LABEL;
  }
  if (failure === SessionsExportFailure.Permanent) {
    return SESSIONS_EXPORT_CSV_UNAVAILABLE_LABEL;
  }
  if (failure === SessionsExportFailure.Retryable) {
    return SESSIONS_EXPORT_CSV_FAILED_LABEL;
  }
  return SESSIONS_EXPORT_CSV_LABEL;
}
