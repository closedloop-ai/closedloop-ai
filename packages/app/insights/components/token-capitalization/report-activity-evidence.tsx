"use client";

import { formatUtcDateTime } from "@repo/app/shared/lib/date-utils";
import { formatNumber } from "@repo/app/shared/lib/format-utils";
import { TablePagination } from "@repo/design-system/components/ui/table-pagination-v2";
import { type ReactNode, useState } from "react";
import { ReportActivityDialog } from "./report-activity-dialog";
import { ReportBreakdown } from "./report-breakdown";
import {
  knownCostCents,
  type ReportActivity,
  type ReportData,
  type ReportFilters,
  resolveAccount,
  totalActivities,
} from "./report-model";
import { ReportSection } from "./report-section";

export function ReportActivityEvidence({
  data,
  rows,
  filters,
  renderArtifact,
}: {
  data: ReportData;
  rows: ReportActivity[];
  filters: ReportFilters;
  renderArtifact: (id: string) => ReactNode;
}) {
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState(25);
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  const start = safePage * pageSize;
  const visibleRows = rows.slice(start, start + pageSize);
  return (
    <ReportSection
      description="Recorded usage in the selected window. Open an activity for exact source timestamps, tokens, billing, accounting evidence and linked artifacts. Bar lengths use the same selected-window scale on every page; the subtotal covers only this page."
      descriptionVisible
      title="Activity evidence"
    >
      <ReportBreakdown
        maxCost={rows.reduce(
          (max, row) => Math.max(max, knownCostCents(row)),
          0
        )}
        rows={visibleRows.map((row) => ({
          id: row.turnId,
          label: (
            <ReportActivityDialog
              activity={row}
              data={data}
              filters={filters}
              renderArtifact={renderArtifact}
            />
          ),
          description: [
            formatUtcDateTime(row.usageTimestamp),
            row.phase,
            resolveAccount(data, row)?.accountCode,
          ]
            .filter(Boolean)
            .join(" · "),
          totals: totalActivities([row]),
        }))}
        totalLabel="Page subtotal"
        treatmentUnavailable={data.financeReviews.length === 0}
      />
      <TablePagination
        className="mt-5"
        onPageChange={setPage}
        onPageSizeChange={(size) => {
          setPageSize(size);
          setPage(0);
        }}
        page={safePage}
        pageSize={pageSize}
        pageSizeOptions={pageSizeOptions}
        readout={
          rows.length === 0
            ? "No usage records"
            : `${formatNumber(start + 1)}–${formatNumber(start + visibleRows.length)} of ${formatNumber(rows.length)} usage records`
        }
        totalPages={totalPages}
      />
    </ReportSection>
  );
}

const pageSizeOptions = [25, 50, 100];
