"use client";

import { useCallback, useState } from "react";
import { ApiError } from "../../shared/api/api-error";
import { useApiClient } from "../../shared/api/use-api-client";
import {
  type AgentSessionQueryFilters,
  sessionsExportPath,
} from "../data-source/agent-sessions-data-source";

export const SessionsExportFailure = {
  Retryable: "retryable",
  Permanent: "permanent",
} as const;
export type SessionsExportFailure =
  (typeof SessionsExportFailure)[keyof typeof SessionsExportFailure];

export function useSessionsCsvExport(filters: AgentSessionQueryFilters): {
  exportCsv: () => void;
  isExporting: boolean;
  exportFailure: SessionsExportFailure | null;
} {
  const api = useApiClient();
  const [isExporting, setIsExporting] = useState(false);
  const [exportFailure, setExportFailure] =
    useState<SessionsExportFailure | null>(null);

  const exportCsv = useCallback(() => {
    if (isExporting) {
      return;
    }
    setIsExporting(true);
    setExportFailure(null);
    api
      .getText(sessionsExportPath(filters))
      .then((csv) => {
        downloadCsv(csv, buildExportFileName(new Date()));
      })
      .catch((error: unknown) => {
        setExportFailure(classifyExportFailure(error));
      })
      .finally(() => setIsExporting(false));
  }, [api, filters, isExporting]);

  return { exportCsv, exportFailure, isExporting };
}

function classifyExportFailure(error: unknown): SessionsExportFailure {
  if (error instanceof ApiError && error.isClientError()) {
    return SessionsExportFailure.Permanent;
  }
  return SessionsExportFailure.Retryable;
}

function downloadCsv(csv: string, fileName: string): void {
  const url = URL.createObjectURL(
    new Blob([csv], { type: "text/csv;charset=utf-8" })
  );
  const anchor = globalThis.document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function buildExportFileName(now: Date): string {
  return `agent-sessions-${now.toISOString().slice(0, 10)}.csv`;
}
