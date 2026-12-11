"use client";

import type { AgentSessionQueryFilters } from "../../data-source/agent-sessions-data-source";
import { useSessionsCsvExport } from "../../hooks/use-sessions-csv-export";
import { SessionsExportMenuItem } from "./sessions-options-menu";

export function SessionsCsvExportMenuItem({
  filters,
}: {
  filters: AgentSessionQueryFilters;
}) {
  const { exportCsv, exportFailure, isExporting } =
    useSessionsCsvExport(filters);
  return (
    <SessionsExportMenuItem
      failure={exportFailure}
      isExporting={isExporting}
      onExport={exportCsv}
    />
  );
}
