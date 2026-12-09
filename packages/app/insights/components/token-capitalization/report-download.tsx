"use client";

import { downloadBlob } from "@repo/app/shared/lib/download-utils";
import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import {
  type ReportData,
  type ReportFilters,
  ReportState,
  resolveReportWindow,
} from "./report-model";

export function ReportDownload({
  data,
  filters,
  state,
}: {
  data: ReportData | null;
  filters: ReportFilters;
  state: ReportState;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const unavailable =
    !data ||
    state === ReportState.Loading ||
    state === ReportState.Unavailable ||
    !resolveReportWindow(data, filters).valid;
  const download = async () => {
    if (!data || unavailable || busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const snapshot =
        state === ReportState.Empty
          ? { ...data, activities: [], sharedFees: [] }
          : data;
      const window = resolveReportWindow(snapshot, filters);
      const [{ buildReportExportData }, { encodeReportWorkbook }] =
        await Promise.all([
          import("./report-export-data"),
          import("./report-workbook"),
        ]);
      const sheets = buildReportExportData(snapshot, filters, new Date());
      const bytes = new Uint8Array(encodeReportWorkbook(sheets));
      const blob = new Blob([bytes.buffer], {
        type: "application/vnd.ms-excel",
      });
      downloadBlob(
        blob,
        `token-capitalization-${fileTimestamp(window.start)}--${fileTimestamp(window.end)}.xls`
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "The workbook could not be downloaded. Try again."
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex flex-col gap-2">
      <Button
        aria-busy={busy}
        disabled={unavailable || busy}
        onClick={download}
        size="sm"
        title="Download the selected UTC window and filters, with all grouping tabs"
        variant="outline"
      >
        {busy ? (
          <Loader2 aria-hidden className="size-4 animate-spin" />
        ) : (
          <Download aria-hidden className="size-4" />
        )}
        {busy ? "Preparing .xls" : "Download .xls"}
      </Button>
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}

function fileTimestamp(timestamp: number): string {
  return new Date(timestamp).toISOString().replaceAll(/[-:.]/g, "");
}
